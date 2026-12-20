package com.promethean.tdiab

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.net.wifi.WifiManager
import android.os.BatteryManager
import android.os.Binder
import android.os.Build
import android.os.IBinder
import android.os.PowerManager
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat
import kotlinx.coroutines.CoroutineExceptionHandler
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeout
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import org.webrtc.Camera1Enumerator
import org.webrtc.Camera2Enumerator
import org.webrtc.CameraVideoCapturer
import org.webrtc.DefaultVideoDecoderFactory
import org.webrtc.DefaultVideoEncoderFactory
import org.webrtc.DataChannel
import org.webrtc.EglBase
import org.webrtc.IceCandidate
import org.webrtc.MediaConstraints
import org.webrtc.PeerConnection
import org.webrtc.PeerConnectionFactory
import org.webrtc.RTCStats
import org.webrtc.RTCStatsReport
import org.webrtc.RendererCommon
import org.webrtc.RtpSender
import org.webrtc.SdpObserver
import org.webrtc.SessionDescription
import org.webrtc.SurfaceTextureHelper
import org.webrtc.SurfaceViewRenderer
import org.webrtc.VideoCapturer
import org.webrtc.VideoSource
import org.webrtc.VideoTrack
import java.util.concurrent.CopyOnWriteArraySet
import java.util.concurrent.atomic.AtomicBoolean
import java.nio.ByteBuffer
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException
import kotlinx.coroutines.suspendCancellableCoroutine

enum class SenderConnectionState {
    DISCONNECTED,
    CONNECTING,
    CONNECTED
}

data class SenderUiState(
    val pairCode: String = "",
    val statusText: String = "Idle",
    val errorText: String? = null,
    val connectionState: SenderConnectionState = SenderConnectionState.DISCONNECTED,
    val isStreaming: Boolean = false,
    val previewAttached: Boolean = false
)

class CameraSenderService : Service() {
    private val senderPrefs by lazy { getSharedPreferences(SENDER_PREFS_NAME, MODE_PRIVATE) }
    private val serviceExceptionHandler = CoroutineExceptionHandler { _, throwable ->
        runCatching {
            ApplicationReportHub.recordCrash("CameraSenderService", throwable)
        }
    }
    private val serviceScope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate + serviceExceptionHandler)
    private val sessionMutex = Mutex()
    private val _uiState = MutableStateFlow(SenderUiState())
    private val localBinder = LocalBinder()
    private val previewRenderers = CopyOnWriteArraySet<SurfaceViewRenderer>()
    private val pendingRemoteIce = mutableListOf<IceCandidate>()
    private var manualDisconnect = false
    private var reconnectJob: Job? = null
    private var readyAnnouncementJob: Job? = null
    private var offerTimeoutJob: Job? = null
    private var postOfferConnectionTimeoutJob: Job? = null
    private val answerDispatchGuard = AtomicBoolean(false)
    private var hasReceivedHostOffer = false
    private var hasReceivedHostSignal = false
    private var hasLoggedInboundIce = false
    private var hasLoggedOutboundIce = false
    private var signalSequence = 0
    private var localIceSequence = 0
    private var activePairCode: String? = null
    private var activeSessionId: String? = null
    private var stickySessionId: String? = null
    private var activeHostSessionId: String? = null
    private val connectStartupLock = Any()
    private var startupPairCode: String? = null
    private var signalTransportRestartJob: Job? = null
    private var statusChannel: DataChannel? = null
    private var statusJob: Job? = null

    private var powerWakeLock: PowerManager.WakeLock? = null
    private var peerConnectionFactory: PeerConnectionFactory? = null
    private var eglBase: EglBase? = null
    private var surfaceTextureHelper: SurfaceTextureHelper? = null
    private var videoCapturer: VideoCapturer? = null
    private var videoSource: VideoSource? = null
    private var videoTrack: VideoTrack? = null
    private var peerConnection: PeerConnection? = null
    private var videoSender: RtpSender? = null
    private var signalClient: NativePairSignalClient? = null
    private var notificationManager: NotificationManager? = null
    private val turnIceService by lazy { TurnIceService() }

    override fun onCreate() {
        super.onCreate()
        notificationManager = getSystemService(NotificationManager::class.java)
        ensureNotificationChannel()
        restoreStickySessionFromStorage()
    }

    override fun onBind(intent: Intent?): IBinder = localBinder

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val action = intent?.action ?: "none"
        val nextPairCode = intent?.getStringExtra(EXTRA_PAIR_CODE)?.trim()?.uppercase().orEmpty()
        logConnectionReport(
            stage = "service-start-command",
            detail = "onStartCommand action=$action; startId=$startId; flags=$flags; pairCode=${nextPairCode.ifBlank { "none" }}; activePairCode=${activePairCode ?: "none"}; activeSession=${activeSessionId ?: "none"}; startupPairCode=${startupPairCode ?: "none"}; state=${_uiState.value.connectionState.name.lowercase()}."
        )
        when (intent?.action) {
            ACTION_CONNECT -> {
                if (nextPairCode.isNotBlank()) {
                    serviceScope.launch {
                        connect(nextPairCode, source = "service-intent")
                    }
                }
            }

            ACTION_DISCONNECT -> {
                serviceScope.launch {
                    disconnectAndStop()
                }
            }
        }
        return START_NOT_STICKY
    }

    override fun onDestroy() {
        runBlocking {
            shutdownSession(notifyStop = false, clearPairCode = false, stopForegroundSession = false)
        }
        peerConnectionFactory?.dispose()
        peerConnectionFactory = null
        eglBase?.release()
        eglBase = null
        serviceScope.cancel()
        super.onDestroy()
    }

    inner class LocalBinder : Binder() {
        val uiState: StateFlow<SenderUiState>
            get() = _uiState

        fun connect(pairCode: String) {
            serviceScope.launch {
                this@CameraSenderService.connect(pairCode, source = "binder")
            }
        }

        fun disconnect() {
            serviceScope.launch {
                disconnectAndStop()
            }
        }

        fun attachPreview(renderer: SurfaceViewRenderer) {
            attachPreviewRenderer(renderer)
        }

        fun detachPreview(renderer: SurfaceViewRenderer) {
            detachPreviewRenderer(renderer)
        }
    }

    private fun initializePeerFactory() {
        if (peerConnectionFactory != null && eglBase != null) return
        runCatching {
            PeerConnectionFactory.initialize(
                PeerConnectionFactory.InitializationOptions.builder(applicationContext)
                    .createInitializationOptions()
            )
        }
        val createdEglBase = runCatching { EglBase.create() }.getOrNull()
        if (createdEglBase == null) {
            updateState(
                pairCode = _uiState.value.pairCode,
                statusText = "Native camera is unavailable on this device.",
                connectionState = SenderConnectionState.DISCONNECTED,
                isStreaming = false,
                errorText = "Unable to initialize the WebRTC rendering stack."
            )
            return
        }
        eglBase = createdEglBase
        peerConnectionFactory = runCatching {
            PeerConnectionFactory.builder()
                .setVideoEncoderFactory(
                    DefaultVideoEncoderFactory(
                        eglBase?.eglBaseContext,
                        true,
                        true
                    )
                )
                .setVideoDecoderFactory(DefaultVideoDecoderFactory(eglBase?.eglBaseContext))
                .createPeerConnectionFactory()
        }.getOrNull()
        if (peerConnectionFactory == null) {
            eglBase?.release()
            eglBase = null
            updateState(
                pairCode = _uiState.value.pairCode,
                statusText = "Native camera is unavailable on this device.",
                connectionState = SenderConnectionState.DISCONNECTED,
                isStreaming = false,
                errorText = "WebRTC factory creation failed."
            )
        }
    }

    private suspend fun connect(pairCode: String, source: String, preservedSessionId: String? = null) {
        if (BuildConfig.SUPABASE_URL.isBlank() || BuildConfig.SUPABASE_ANON_KEY.isBlank()) {
            logConnectionReport(
                stage = "config-missing",
                detail = "Supabase configuration is missing for native sender startup.",
                severity = "WARN",
                pairCode = pairCode
            )
            updateState(
                pairCode = pairCode,
                statusText = "Native sender is missing Supabase config.",
                connectionState = SenderConnectionState.DISCONNECTED,
                isStreaming = false,
                errorText = "Set VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY for the Android build."
            )
            return
        }
        val claimedStartup = claimConnectStartup(pairCode)
        if (!claimedStartup) {
            logConnectionReport(
                stage = "connect-ignored-startup-in-progress",
                detail = "Ignored connect request from $source because sender startup is already in progress for this pair code.",
                severity = "WARN",
                pairCode = pairCode
            )
            return
        }
        val currentState = _uiState.value.connectionState
        val hasActiveSessionForPair = activePairCode == pairCode &&
            activeSessionId != null &&
            !manualDisconnect &&
            (currentState == SenderConnectionState.CONNECTING ||
                currentState == SenderConnectionState.CONNECTED ||
                peerConnection != null ||
                hasReceivedHostOffer)
        if (hasActiveSessionForPair) {
            releaseConnectStartup(pairCode)
            logConnectionReport(
                stage = "connect-ignored-active-session",
                detail = "Ignored connect request from $source because this pair code already has an active sender session in progress.",
                severity = "WARN",
                pairCode = pairCode
            )
            return
        }
        val hasLinkedSessionForPair = activePairCode == pairCode &&
            signalClient != null &&
            (peerConnection?.remoteDescription != null || hasReceivedHostOffer)
        if (hasLinkedSessionForPair) {
            releaseConnectStartup(pairCode)
            logConnectionReport(
                stage = "connect-ignored-linked-session",
                detail = "Ignored connect request from $source because this pair code already has an active linked sender session.",
                severity = "WARN",
                pairCode = pairCode
            )
            return
        }
        if (activePairCode == pairCode &&
            signalClient != null &&
            (currentState == SenderConnectionState.CONNECTING || currentState == SenderConnectionState.CONNECTED)
        ) {
            releaseConnectStartup(pairCode)
            logConnectionReport(
                stage = "connect-ignored-duplicate",
                detail = "Ignored duplicate connect request from $source while sender was already active for this pair code.",
                severity = "WARN",
                pairCode = pairCode
            )
            return
        }

        manualDisconnect = false
        hasReceivedHostOffer = false
        hasReceivedHostSignal = false
        hasLoggedInboundIce = false
        hasLoggedOutboundIce = false
        signalSequence = 0
        localIceSequence = 0
        activePairCode = pairCode
        activeHostSessionId = null
        reconnectJob?.cancel()
        val reusedSessionId = preservedSessionId ?: stickySessionId
        logConnectionReport(
            stage = "connect-requested",
            detail = "Connect requested from $source; senderSession=${reusedSessionId ?: "new"}.",
            pairCode = pairCode
        )
        initializePeerFactory()
        if (peerConnectionFactory == null || eglBase == null) {
            releaseConnectStartup(pairCode)
            logConnectionReport(
                stage = "webrtc-init-failed",
                detail = "WebRTC initialization did not complete.",
                severity = "ERROR",
                pairCode = pairCode
            )
            updateState(
                pairCode = pairCode,
                statusText = "Native camera is unavailable on this device.",
                connectionState = SenderConnectionState.DISCONNECTED,
                isStreaming = false,
                errorText = "WebRTC initialization did not complete."
            )
            return
        }
        startForeground(NOTIFICATION_ID, buildNotification("Starting native sender…"))
        acquireWakeLock()
        updateState(
            pairCode = pairCode,
            statusText = "Opening native camera…",
            connectionState = SenderConnectionState.CONNECTING,
            isStreaming = true,
            errorText = null
        )

        try {
            shutdownSession(notifyStop = false, clearPairCode = false, stopForegroundSession = false)
            activeSessionId = reusedSessionId ?: java.util.UUID.randomUUID().toString()
            stickySessionId = activeSessionId
            persistStickySession(pairCode, activeSessionId!!)
            val track = startLocalVideoCapture()
            val iceServers = resolveIceServers(pairCode)
            val rtcPeer = createPeerConnection(iceServers)
            peerConnection = rtcPeer
            videoSender = rtcPeer.addTrack(track)
            attachTrackToPreviews(track)

            val nextSignalClient = NativePairSignalClient(
                supabaseUrl = BuildConfig.SUPABASE_URL,
                apiKey = BuildConfig.SUPABASE_ANON_KEY,
                pairCode = pairCode,
                scope = serviceScope,
                onSignalMessage = ::handleSignalMessage,
                onTransportFailure = ::handleSignalTransportFailure
            )
            signalClient = nextSignalClient
            logConnectionReport(
                stage = "signal-connecting",
                detail = "Opening Supabase realtime channel for pairing.",
                pairCode = pairCode
            )
            withContext(Dispatchers.IO) {
                nextSignalClient.connect()
            }

            logConnectionReport(
                stage = "waiting-host-offer",
                detail = "Camera is ready and waiting for host offer.",
                pairCode = pairCode
            )
            updateState(
                pairCode = pairCode,
                statusText = "Native camera ready. Waiting for host offer…",
                connectionState = SenderConnectionState.CONNECTING,
                isStreaming = true,
                errorText = null
            )
            startReadyAnnouncements(nextSignalClient, pairCode)
            startOfferTimeoutMonitor(pairCode)
            releaseConnectStartup(pairCode)
        } catch (error: Throwable) {
            releaseConnectStartup(pairCode)
            logConnectionReport(
                stage = "connect-failed",
                detail = error.message ?: "Unknown startup failure.",
                severity = "ERROR",
                pairCode = pairCode
            )
            updateState(
                pairCode = pairCode,
                statusText = "Native sender failed to start.",
                connectionState = SenderConnectionState.DISCONNECTED,
                isStreaming = false,
                errorText = error.message ?: "Unknown startup failure."
            )
            shutdownSession(notifyStop = false, clearPairCode = false, stopForegroundSession = false)
            releaseWakeLock()
        }
    }

    private fun createSignalClient(pairCode: String): NativePairSignalClient {
        return NativePairSignalClient(
            supabaseUrl = BuildConfig.SUPABASE_URL,
            apiKey = BuildConfig.SUPABASE_ANON_KEY,
            pairCode = pairCode,
            scope = serviceScope,
            onSignalMessage = ::handleSignalMessage,
            onTransportFailure = ::handleSignalTransportFailure
        )
    }

    private fun handleSignalTransportFailure(reason: String?) {
        if (manualDisconnect) return
        val pairCode = activePairCode ?: return
        val detail = reason ?: "Signaling transport dropped."
        logConnectionReport(
            stage = "signal-transport-failure",
            detail = detail,
            severity = "WARN",
            pairCode = pairCode
        )
        if (signalTransportRestartJob?.isActive == true) {
            logConnectionReport(
                stage = "signal-transport-restart-already-running",
                detail = "A signaling transport restart is already in progress.",
                severity = "INFO",
                pairCode = pairCode
            )
            return
        }
        signalTransportRestartJob = serviceScope.launch(Dispatchers.IO) {
            try {
                restartSignalTransport(detail)
            } finally {
                signalTransportRestartJob = null
            }
        }
    }

    private suspend fun restartSignalTransport(reason: String) {
        val pairCode = activePairCode ?: return
        val sessionId = activeSessionId ?: stickySessionId
        val previousClient = signalClient
        if (previousClient == null) {
            logConnectionReport(
                stage = "signal-transport-restart-skipped",
                detail = "Skipping signaling restart because no active signaling client exists.",
                severity = "WARN",
                pairCode = pairCode
            )
            return
        }
        logConnectionReport(
            stage = "signal-transport-restart-start",
            detail = "$reason Reconnecting signaling without changing sender session ${sessionId ?: "none"}.",
            severity = "WARN",
            pairCode = pairCode
        )
        readyAnnouncementJob?.cancel()
        readyAnnouncementJob = null
        val replacementClient = createSignalClient(pairCode)
        signalClient = replacementClient
        runCatching { previousClient.close() }
        if (manualDisconnect || activePairCode != pairCode) {
            return
        }
        try {
            withContext(Dispatchers.IO) {
                replacementClient.connect()
            }
            logConnectionReport(
                stage = "signal-transport-restart-complete",
                detail = "Signaling transport restored for sender session ${sessionId ?: "none"}.",
                pairCode = pairCode
            )
            if (!hasReceivedHostSignal && !hasReceivedHostOffer) {
                startReadyAnnouncements(replacementClient, pairCode)
            }
        } catch (error: Throwable) {
            logConnectionReport(
                stage = "signal-transport-restart-failed",
                detail = error.message ?: "Failed to restart signaling transport.",
                severity = "ERROR",
                pairCode = pairCode
            )
            if (!manualDisconnect) {
                signalTransportRestartJob = serviceScope.launch(Dispatchers.IO) {
                    delay(2_000)
                    if (!manualDisconnect && activePairCode == pairCode && signalClient === replacementClient) {
                        try {
                            restartSignalTransport("Retrying signaling transport restart.")
                        } finally {
                            signalTransportRestartJob = null
                        }
                    }
                }
            }
        }
    }

    private suspend fun startLocalVideoCapture(): VideoTrack {
        val factory = peerConnectionFactory ?: error("PeerConnectionFactory was not initialized.")
        val eglContext = eglBase?.eglBaseContext ?: error("EGL context unavailable.")
        val capturer = createVideoCapturer() ?: error("No usable Android camera was found.")
        try {
            val helper = SurfaceTextureHelper.create("TDIAB-CameraCapture", eglContext)
                ?: error("Failed to create SurfaceTextureHelper.")
            val source = factory.createVideoSource(false)
            capturer.initialize(helper, applicationContext, source.capturerObserver)
            capturer.startCapture(1280, 720, 30)

            val track = factory.createVideoTrack("tdiab-native-camera", source).apply {
                setEnabled(true)
            }

            videoCapturer = capturer
            surfaceTextureHelper = helper
            videoSource = source
            videoTrack = track
            return track
        } catch (error: Throwable) {
            runCatching { capturer.dispose() }
            throw error
        }
    }

    private fun createVideoCapturer(): CameraVideoCapturer? {
        val enumerator = if (Camera2Enumerator.isSupported(applicationContext)) {
            Camera2Enumerator(applicationContext)
        } else {
            Camera1Enumerator(true)
        }

        val preferredDevice = enumerator.deviceNames.firstOrNull { enumerator.isBackFacing(it) }
            ?: enumerator.deviceNames.firstOrNull()
            ?: return null

        return enumerator.createCapturer(preferredDevice, null)
    }

    private suspend fun resolveIceServers(pairCode: String): List<PeerConnection.IceServer> {
        val legacyIceServers = buildLegacyIceServers()
        return try {
            val fetchedIceServers = withTimeout(8_000) {
                turnIceService.fetchIceServers()
            }
            if (fetchedIceServers.isNullOrEmpty()) {
                logConnectionReport(
                    stage = "turn-ice-config-fallback",
                    detail = "TURN credential fetch failed; using legacy fallback ICE servers.",
                    severity = "WARN",
                    pairCode = pairCode
                )
                legacyIceServers
            } else {
                logConnectionReport(
                    stage = "turn-ice-config",
                    detail = "Using temporary TURN ICE configuration from Supabase Edge Function; serverCount=${fetchedIceServers.size}.",
                    pairCode = pairCode
                )
                fetchedIceServers
            }
        } catch (error: Throwable) {
            logConnectionReport(
                stage = "turn-ice-config-fallback",
                detail = "TURN credential fetch failed; using legacy fallback ICE servers. ${error.message ?: "unknown error"}",
                severity = "WARN",
                pairCode = pairCode
            )
            legacyIceServers
        }
    }

    private fun createPeerConnection(iceServers: List<PeerConnection.IceServer>): PeerConnection {
        val rtcConfig = PeerConnection.RTCConfiguration(iceServers)
        rtcConfig.sdpSemantics = PeerConnection.SdpSemantics.UNIFIED_PLAN
        val connection = peerConnectionFactory?.createPeerConnection(
            rtcConfig,
            object : PeerConnection.Observer {
                override fun onIceCandidate(candidate: IceCandidate) {
                    runCatching {
                        val currentSignalClient = signalClient ?: return@runCatching
                        localIceSequence += 1
                        if (!hasLoggedOutboundIce) {
                            hasLoggedOutboundIce = true
                            logConnectionReport(
                                stage = "sender-ice-generated",
                                detail = "Local ICE candidates are being generated and sent; sequence=$localIceSequence; ${describeIceCandidate(candidate)}; ${describePeerState(peerConnection)}."
                            )
                        } else {
                            logConnectionReport(
                                stage = "sender-ice-generated",
                                detail = "Local ICE candidate #$localIceSequence generated; mid=${candidate.sdpMid ?: "none"}; index=${candidate.sdpMLineIndex}; ${describeIceCandidate(candidate)}; ${describePeerState(peerConnection)}."
                            )
                        }
                        serviceScope.launch {
                            runCatching {
                                currentSignalClient.send(
                                    PairSignalMessagePayload(
                                        type = "ice",
                                        from = "sender",
                                        ts = System.currentTimeMillis(),
                                        sessionId = activeSessionId,
                                        payload = buildJsonObject {
                                            put("candidate", candidate.sdp)
                                            candidate.sdpMid?.let { put("sdpMid", it) } ?: put("sdpMid", JsonNull)
                                            put("sdpMLineIndex", candidate.sdpMLineIndex)
                                        }
                                    )
                                )
                                logConnectionReport(
                                    stage = "sender-ice-dispatched",
                                    detail = "Local ICE candidate #$localIceSequence dispatched to host; mid=${candidate.sdpMid ?: "none"}; index=${candidate.sdpMLineIndex}; session=${activeSessionId ?: "none"}; ${describeIceCandidate(candidate)}; ${describePeerState(peerConnection)}."
                                )
                            }.onFailure { error ->
                                logConnectionReport(
                                    stage = "ice-send-failed",
                                    detail = "Failed to send ICE candidate #$localIceSequence; mid=${candidate.sdpMid ?: "none"}; index=${candidate.sdpMLineIndex}; ${describeIceCandidate(candidate)}; ${error.message ?: "unknown error"}; ${describePeerState(peerConnection)}.",
                                    severity = "WARN",
                                    pairCode = activePairCode
                                )
                            }
                        }
                    }.onFailure { error ->
                        logConnectionReport(
                            stage = "ice-callback-crashed",
                            detail = error.message ?: "Unhandled exception in ICE callback.",
                            severity = "ERROR",
                            pairCode = activePairCode
                        )
                    }
                }

                override fun onConnectionChange(newState: PeerConnection.PeerConnectionState) {
                    runCatching {
                        logConnectionReport(
                            stage = "peer-connection-state",
                            detail = "PeerConnection state=${newState.name.lowercase()}; ${describePeerState(peerConnection)}.",
                            severity = if (newState == PeerConnection.PeerConnectionState.FAILED) "WARN" else "INFO",
                            pairCode = activePairCode
                        )
                        when (newState) {
                            PeerConnection.PeerConnectionState.CONNECTED -> {
                                postOfferConnectionTimeoutJob?.cancel()
                                postOfferConnectionTimeoutJob = null
                                logConnectionReport(
                                    stage = "peer-connected",
                                    detail = "WebRTC peer connection reached CONNECTED state."
                                )
                                logSelectedCandidatePair("selected-candidate-pair", newState.name.lowercase(), peerConnection)
                                updateState(
                                    pairCode = activePairCode.orEmpty(),
                                    statusText = "Native stream live.",
                                    connectionState = SenderConnectionState.CONNECTED,
                                    isStreaming = true,
                                    errorText = null
                                )
                            }

                            PeerConnection.PeerConnectionState.FAILED -> {
                                if (!manualDisconnect) {
                                    scheduleReconnect("WebRTC connection ${newState.name.lowercase()}.")
                                }
                            }

                            else -> Unit
                        }
                    }.onFailure { error ->
                        logConnectionReport(
                            stage = "connection-change-callback-crashed",
                            detail = error.message ?: "Unhandled exception in connection change callback.",
                            severity = "ERROR",
                            pairCode = activePairCode
                        )
                    }
                }

                override fun onIceConnectionChange(state: PeerConnection.IceConnectionState) {
                    runCatching {
                        logConnectionReport(
                            stage = "ice-connection-state",
                            detail = "ICE connection state changed to ${state.name.lowercase()}; ${describePeerState(peerConnection)}.",
                            severity = if (state == PeerConnection.IceConnectionState.FAILED) "WARN" else "INFO"
                        )
                        if (state == PeerConnection.IceConnectionState.CONNECTED || state == PeerConnection.IceConnectionState.COMPLETED) {
                            logSelectedCandidatePair("selected-candidate-pair", state.name.lowercase(), peerConnection)
                        }
                        if (state == PeerConnection.IceConnectionState.FAILED && !manualDisconnect) {
                            scheduleReconnect("ICE ${state.name.lowercase()}.")
                        }
                    }.onFailure { error ->
                        logConnectionReport(
                            stage = "ice-connection-change-callback-crashed",
                            detail = error.message ?: "Unhandled exception in ICE connection change callback.",
                            severity = "ERROR",
                            pairCode = activePairCode
                        )
                    }
                }

                override fun onIceGatheringChange(newState: PeerConnection.IceGatheringState) {
                    runCatching {
                        logConnectionReport(
                            stage = "ice-gathering-state",
                            detail = "ICE gathering state changed to ${newState.name.lowercase()}; ${describePeerState(peerConnection)}.",
                            pairCode = activePairCode
                        )
                    }.onFailure { error ->
                        logConnectionReport(
                            stage = "ice-gathering-change-callback-crashed",
                            detail = error.message ?: "Unhandled exception in ICE gathering change callback.",
                            severity = "ERROR",
                            pairCode = activePairCode
                        )
                    }
                }

                override fun onSignalingChange(newState: PeerConnection.SignalingState) = Unit
                override fun onIceConnectionReceivingChange(receiving: Boolean) = Unit
                override fun onIceCandidatesRemoved(candidates: Array<out IceCandidate>) = Unit
                override fun onAddStream(stream: org.webrtc.MediaStream) = Unit
                override fun onRemoveStream(stream: org.webrtc.MediaStream) = Unit
                override fun onDataChannel(dataChannel: DataChannel) {
                    if (dataChannel.label() == "camera-status") attachStatusChannel(dataChannel)
                }
                override fun onRenegotiationNeeded() = Unit
                override fun onAddTrack(receiver: org.webrtc.RtpReceiver, mediaStreams: Array<out org.webrtc.MediaStream>) = Unit
            }
        )

        return connection ?: error("Unable to create native WebRTC peer connection.")
    }

    private fun attachStatusChannel(channel: DataChannel) {
        fun updateChannelState() {
            serviceScope.launch {
                if (statusChannel !== channel) return@launch
                if (channel.state() != DataChannel.State.OPEN) {
                    statusJob?.cancel()
                    statusJob = null
                    return@launch
                }
                if (statusJob?.isActive == true) return@launch
                statusJob = launch {
                    var lastStatus = ""
                    while (statusChannel === channel && channel.state() == DataChannel.State.OPEN) {
                        val status = cameraDeviceStatus()
                        if (status != lastStatus) {
                            val sent = channel.send(DataChannel.Buffer(ByteBuffer.wrap(status.toByteArray(Charsets.UTF_8)), false))
                            if (sent) lastStatus = status
                            else logConnectionReport("camera-status-send-failed", "Unable to send phone camera status.", "WARN")
                        }
                        delay(10_000)
                    }
                }
            }
        }
        serviceScope.launch {
            if (peerConnection == null) return@launch
            statusJob?.cancel()
            statusJob = null
            statusChannel = channel
            channel.registerObserver(object : DataChannel.Observer {
                override fun onBufferedAmountChange(previousAmount: Long) = Unit
                override fun onStateChange() = updateChannelState()
                override fun onMessage(buffer: DataChannel.Buffer) = Unit
            })
            updateChannelState()
        }
    }

    @Suppress("DEPRECATION")
    private fun cameraDeviceStatus(): String {
        val battery = getSystemService(BatteryManager::class.java)
            ?.getIntProperty(BatteryManager.BATTERY_PROPERTY_CAPACITY)
            ?.takeIf { it in 0..100 }
        val connectivity = getSystemService(ConnectivityManager::class.java)
        val activeNetwork = connectivity?.activeNetwork
        val capabilities = activeNetwork?.let { connectivity?.getNetworkCapabilities(it) }
        val wifi = applicationContext.getSystemService(Context.WIFI_SERVICE) as? WifiManager
        val rssi = if (capabilities?.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) == true) wifi?.connectionInfo?.rssi else null
        val signal = rssi?.takeIf { it in -126..0 }?.let { WifiManager.calculateSignalLevel(it, 5) }
        return buildJsonObject {
            if (battery == null) put("batteryPercent", JsonNull) else put("batteryPercent", battery)
            if (signal == null) put("wifiSignalLevel", JsonNull) else put("wifiSignalLevel", signal)
        }.toString()
    }

    private suspend fun handleSignalMessage(message: PairSignalMessagePayload) {
        if (message.from != "host") return

        val pairCode = activePairCode.orEmpty()
        val currentPeer = peerConnection
        val currentSignalClient = signalClient
        if (!hasReceivedHostSignal) {
            hasReceivedHostSignal = true
            logConnectionReport(
                stage = "host-signal-observed",
                detail = "First host signal observed; pausing ready announcements while the handshake resolves.",
                pairCode = pairCode
            )
        }
        signalSequence += 1
        logConnectionReport(
            stage = "host-signal-received",
            detail = "Received host signal #$signalSequence: type=${message.type}; session=${message.sessionId ?: "none"}; activeHostSession=${activeHostSessionId ?: "none"}; activeSenderSession=${activeSessionId ?: "none"}; ${describePeerState(currentPeer)}",
            pairCode = pairCode
        )
        if (message.sessionId != null && activeHostSessionId != null && message.sessionId != activeHostSessionId) {
            if (currentPeer?.remoteDescription != null ||
                hasReceivedHostOffer ||
                _uiState.value.connectionState == SenderConnectionState.CONNECTED
            ) {
                logConnectionReport(
                    stage = "host-session-stale",
                    detail = "Ignoring stale host signal session ${message.sessionId}; active session is ${activeHostSessionId}.",
                    severity = "WARN",
                    pairCode = pairCode
                )
                return
            }
            logConnectionReport(
                stage = "host-session-adopted",
                detail = "Adopting refreshed host session ${message.sessionId}; previous session was ${activeHostSessionId}.",
                severity = "INFO",
                pairCode = pairCode
            )
        }
        if (message.sessionId != null) {
            activeHostSessionId = message.sessionId
        }
        val rtcPeer = currentPeer ?: return
        val signalTransportClient = currentSignalClient ?: return
        var stopRequested = false

        sessionMutex.withLock {
            when (message.type) {
                "offer" -> {
                    if (rtcPeer.signalingState() != PeerConnection.SignalingState.STABLE || rtcPeer.remoteDescription != null) {
                        logConnectionReport(
                            stage = "offer-ignored",
                            detail = "Host offer ignored because peer state was not stable (${rtcPeer.signalingState()}) or remote description already existed; ${describePeerState(rtcPeer)}.",
                            severity = "WARN",
                            pairCode = pairCode
                        )
                        return@withLock
                    }
                    logConnectionReport(
                        stage = "offer-received",
                        detail = "Host offer received; preparing answer for host session ${activeHostSessionId ?: "unknown"}; ${describePeerState(rtcPeer)}."
                    )
                    try {
                        val payload = message.payload as? JsonObject ?: run {
                            runCatching {
                                sendSenderErrorSignal(
                                    signalClient = signalTransportClient,
                                    pairCode = pairCode,
                                    stage = "offer-payload-missing",
                                    detail = "Host offer payload was missing or malformed."
                                )
                            }
                            logConnectionReport(
                                stage = "offer-payload-missing",
                                detail = "Host offer payload was missing or malformed.",
                                severity = "ERROR",
                                pairCode = pairCode
                            )
                            return@withLock
                        }
                        val sdp = payload["sdp"]?.jsonPrimitive?.content ?: run {
                            runCatching {
                                sendSenderErrorSignal(
                                    signalClient = signalTransportClient,
                                    pairCode = pairCode,
                                    stage = "offer-sdp-missing",
                                    detail = "Host offer was missing the SDP payload."
                                )
                            }
                            logConnectionReport(
                                stage = "offer-sdp-missing",
                                detail = "Host offer was missing the SDP payload.",
                                severity = "ERROR",
                                pairCode = pairCode
                            )
                            return@withLock
                        }
                        logConnectionReport(
                            stage = "remote-description-start",
                            detail = "Applying remote host offer to the peer connection; ${describePeerState(rtcPeer)}.",
                            pairCode = pairCode
                        )
                        val remoteDescriptionResult = runCatching {
                            withTimeout(10_000) {
                                rtcPeer.setRemoteDescriptionAwait(SessionDescription(SessionDescription.Type.OFFER, sdp))
                            }
                        }
                        if (remoteDescriptionResult.isFailure) {
                            val failureDetail = remoteDescriptionResult.exceptionOrNull()?.message
                                ?: "Failed to apply remote host offer."
                            runCatching {
                                sendSenderErrorSignal(
                                    signalClient = signalTransportClient,
                                    pairCode = pairCode,
                                    stage = "remote-description-failed",
                                    detail = failureDetail,
                                    severity = "ERROR"
                                )
                            }
                            logConnectionReport(
                                stage = "remote-description-failed",
                                detail = failureDetail,
                                severity = "ERROR",
                                pairCode = pairCode
                            )
                            if (!manualDisconnect) {
                                startReadyAnnouncements(signalTransportClient, pairCode)
                            }
                            return@withLock
                        }
                        hasReceivedHostOffer = true
                        readyAnnouncementJob?.cancel()
                        readyAnnouncementJob = null
                        offerTimeoutJob?.cancel()
                        offerTimeoutJob = null
                        logConnectionReport(
                            stage = "remote-description-set",
                            detail = "Remote host offer applied successfully; ${describePeerState(rtcPeer)}.",
                            pairCode = pairCode
                        )
                        drainPendingIce(rtcPeer)
                        logConnectionReport(
                            stage = "answer-create-start",
                            detail = "Creating local answer from the applied host offer; ${describePeerState(rtcPeer)}.",
                            pairCode = pairCode
                        )
                        val answerResult = runCatching {
                            withTimeout(10_000) {
                                rtcPeer.createAnswerAwait()
                            }
                        }
                        if (answerResult.isFailure) {
                            val failureDetail = answerResult.exceptionOrNull()?.message
                                ?: "Failed to create local answer."
                            runCatching {
                                sendSenderErrorSignal(
                                    signalClient = signalTransportClient,
                                    pairCode = pairCode,
                                    stage = "answer-create-failed",
                                    detail = failureDetail,
                                    severity = "ERROR"
                                )
                            }
                            logConnectionReport(
                                stage = "answer-create-failed",
                                detail = failureDetail,
                                severity = "ERROR",
                                pairCode = pairCode
                            )
                            hasReceivedHostOffer = false
                            if (!manualDisconnect) {
                                startReadyAnnouncements(signalTransportClient, pairCode)
                            }
                            return@withLock
                        }
                        val answer = answerResult.getOrThrow()
                        logConnectionReport(
                            stage = "answer-created",
                            detail = "Local answer created; applying local description; ${describePeerState(rtcPeer)}.",
                            pairCode = pairCode
                        )
                        val answerToSend = PairSignalMessagePayload(
                            type = "answer",
                            from = "sender",
                            ts = System.currentTimeMillis(),
                            sessionId = activeSessionId ?: message.sessionId,
                            payload = buildJsonObject {
                                put("type", answer.type.canonicalForm())
                                put("sdp", answer.description)
                            }
                        )
                        runCatching { drainPendingIce(rtcPeer) }
                        applyLocalDescriptionAndSendAnswer(
                            rtcPeer = rtcPeer,
                            signalClient = signalTransportClient,
                            answer = answer,
                            answerMessage = answerToSend,
                            pairCode = pairCode
                        )
                    } catch (error: Throwable) {
                        val failureDetail = error.message ?: "Offer handling failed."
                        runCatching {
                            sendSenderErrorSignal(
                                signalClient = signalTransportClient,
                                pairCode = pairCode,
                                stage = "offer-handling-failed",
                                detail = failureDetail,
                                severity = "ERROR"
                            )
                        }
                        logConnectionReport(
                            stage = "offer-handling-failed",
                            detail = failureDetail,
                            severity = "ERROR",
                            pairCode = pairCode
                        )
                        if (!manualDisconnect) {
                            scheduleReconnect("Offer handling failed.")
                        }
                    }
                }

                "ice" -> {
                    val payload = message.payload as? JsonObject ?: return@withLock
                    val candidate = payload.toIceCandidate() ?: return@withLock
                    if (!hasLoggedInboundIce) {
                        hasLoggedInboundIce = true
                        logConnectionReport(
                            stage = "host-ice-received",
                            detail = "Host ICE candidates are being received; ${describePeerState(rtcPeer)}.",
                            pairCode = pairCode
                        )
                    }
                    if (rtcPeer.remoteDescription != null) {
                        logConnectionReport(
                            stage = "host-ice-apply-start",
                            detail = "Applying host ICE candidate; mid=${candidate.sdpMid ?: "none"}; index=${candidate.sdpMLineIndex}; ${describeIceCandidate(candidate)}; ${describePeerState(rtcPeer)}.",
                            pairCode = pairCode
                        )
                        runCatching { rtcPeer.addIceCandidate(candidate) }
                            .onSuccess {
                                logConnectionReport(
                                    stage = "host-ice-applied",
                                    detail = "Applied host ICE candidate; mid=${candidate.sdpMid ?: "none"}; index=${candidate.sdpMLineIndex}; ${describeIceCandidate(candidate)}; ${describePeerState(rtcPeer)}.",
                                    pairCode = pairCode
                                )
                            }
                            .onFailure { error ->
                                logConnectionReport(
                                    stage = "host-ice-apply-failed",
                                    detail = "Failed to apply remote ICE candidate; mid=${candidate.sdpMid ?: "none"}; index=${candidate.sdpMLineIndex}; ${describeIceCandidate(candidate)}; ${error.message ?: "unknown error"}; ${describePeerState(rtcPeer)}.",
                                    severity = "WARN",
                                    pairCode = pairCode
                                )
                                pendingRemoteIce += candidate
                            }
                    } else {
                        pendingRemoteIce += candidate
                        logConnectionReport(
                            stage = "host-ice-queued",
                            detail = "Queued host ICE candidate until remote description is set; mid=${candidate.sdpMid ?: "none"}; index=${candidate.sdpMLineIndex}; ${describeIceCandidate(candidate)}; ${describePeerState(rtcPeer)}.",
                            pairCode = pairCode
                        )
                    }
                }

                "stop" -> {
                    logConnectionReport(
                        stage = "host-stop",
                        detail = "Host requested sender stop.",
                        severity = "WARN"
                    )
                    manualDisconnect = true
                    stopRequested = true
                }
            }
        }

        if (stopRequested) {
            shutdownSession(notifyStop = false)
            stopForeground(STOP_FOREGROUND_REMOVE)
            stopSelf()
        }
    }

    private suspend fun drainPendingIce(connection: PeerConnection) {
        if (pendingRemoteIce.isEmpty()) return
        val queued = pendingRemoteIce.toList()
        pendingRemoteIce.clear()
        logConnectionReport(
            stage = "pending-ice-drain",
            detail = "Draining ${queued.size} queued remote ICE candidates; ${describePeerState(connection)}.",
            pairCode = activePairCode.orEmpty()
        )
        queued.forEachIndexed { index, candidate ->
            runCatching { connection.addIceCandidate(candidate) }
                .onSuccess {
                    logConnectionReport(
                        stage = "pending-ice-applied",
                        detail = "Applied queued remote ICE candidate #${index + 1}/${queued.size}; mid=${candidate.sdpMid ?: "none"}; index=${candidate.sdpMLineIndex}; ${describeIceCandidate(candidate)}; ${describePeerState(connection)}.",
                        pairCode = activePairCode.orEmpty()
                    )
                }
                .onFailure { error ->
                    pendingRemoteIce += candidate
                    logConnectionReport(
                        stage = "pending-ice-requeue",
                        detail = "Queued remote ICE candidate #${index + 1}/${queued.size} could not be applied; mid=${candidate.sdpMid ?: "none"}; index=${candidate.sdpMLineIndex}; ${describeIceCandidate(candidate)}; ${error.message ?: "unknown error"}; ${describePeerState(connection)}.",
                        severity = "WARN",
                        pairCode = activePairCode.orEmpty()
                    )
                }
        }
    }

    private fun applyLocalDescriptionAndSendAnswer(
        rtcPeer: PeerConnection,
        signalClient: NativePairSignalClient,
        answer: SessionDescription,
        answerMessage: PairSignalMessagePayload,
        pairCode: String
    ) {
        serviceScope.launch(Dispatchers.IO) {
            fun dispatchAnswer(trigger: String, detail: String? = null, severity: String = "INFO") {
                if (!answerDispatchGuard.compareAndSet(false, true)) {
                    logConnectionReport(
                        stage = "answer-dispatch-skipped",
                        detail = "Ignoring duplicate answer dispatch trigger $trigger; answer send is already in-flight.",
                        severity = "INFO",
                        pairCode = pairCode
                    )
                    return
                }
                val dispatchDetail = if (detail == null) "Dispatching answer via $trigger." else "Dispatching answer via $trigger; $detail"
                logConnectionReport(
                    stage = "answer-dispatch-triggered",
                    detail = dispatchDetail,
                    severity = severity,
                    pairCode = pairCode
                )
                serviceScope.launch(Dispatchers.IO, start = CoroutineStart.UNDISPATCHED) {
                    try {
                        sendAnswerToHost(rtcPeer, signalClient, answerMessage, pairCode)
                    } catch (error: Throwable) {
                        answerDispatchGuard.set(false)
                        logConnectionReport(
                            stage = "answer-dispatch-failed",
                            detail = error.message ?: "Answer dispatch failed after $trigger.",
                            severity = "ERROR",
                            pairCode = pairCode
                        )
                    }
                }
            }

            try {
                logConnectionReport(
                    stage = "local-description-native-call-start",
                    detail = "Calling PeerConnection.setLocalDescription with the created local answer.",
                    pairCode = pairCode
                )
                serviceScope.launch(Dispatchers.IO) {
                    delay(2_500)
                    if (!answerDispatchGuard.get()) {
                        val detail = "Timed out waiting for local-description callback."
                        logConnectionReport(
                            stage = "local-description-timeout-fallback",
                            detail = "Proceeding with answer dispatch despite callback timeout.",
                            severity = "WARN",
                            pairCode = pairCode
                        )
                        runCatching {
                            sendSenderErrorSignal(
                                signalClient = signalClient,
                                pairCode = pairCode,
                                stage = "local-description-timeout-fallback",
                                detail = detail
                            )
                        }
                        dispatchAnswer("local-description-timeout", detail, "WARN")
                    }
                }
                rtcPeer.setLocalDescription(
                    object : SdpObserver {
                        override fun onCreateSuccess(sessionDescription: SessionDescription?) = Unit

                        override fun onSetSuccess() {
                            logConnectionReport(
                                stage = "local-description-callback-success",
                                detail = "PeerConnection.setLocalDescription reported success.",
                                pairCode = pairCode
                            )
                            serviceScope.launch(Dispatchers.IO) {
                                runCatching { drainPendingIce(rtcPeer) }
                            }
                            logConnectionReport(
                                stage = "local-description-set",
                                detail = "Local answer applied successfully.",
                                pairCode = pairCode
                            )
                            if (!answerDispatchGuard.get()) {
                                dispatchAnswer("local-description-callback-success")
                            }
                        }

                        override fun onSetFailure(error: String?) {
                            val failureDetail = error ?: "PeerConnection.setLocalDescription reported failure."
                            logConnectionReport(
                                stage = "local-description-failed",
                                detail = failureDetail,
                                severity = "ERROR",
                                pairCode = pairCode
                            )
                            serviceScope.launch(Dispatchers.IO) {
                                runCatching {
                                    sendSenderErrorSignal(
                                        signalClient = signalClient,
                                        pairCode = pairCode,
                                        stage = "local-description-failed",
                                        detail = failureDetail,
                                        severity = "ERROR"
                                    )
                                }
                            }
                            if (!answerDispatchGuard.get()) {
                                dispatchAnswer("local-description-callback-failure", failureDetail, "WARN")
                            }
                        }

                        override fun onCreateFailure(error: String?) = Unit
                    },
                    answer
                )
            } catch (error: Throwable) {
                val failureDetail = error.message ?: "PeerConnection.setLocalDescription reported failure."
                logConnectionReport(
                    stage = "local-description-failed",
                    detail = failureDetail,
                    severity = "ERROR",
                    pairCode = pairCode
                )
                runCatching {
                    sendSenderErrorSignal(
                        signalClient = signalClient,
                        pairCode = pairCode,
                        stage = "local-description-failed",
                        detail = failureDetail,
                        severity = "ERROR"
                    )
                }
                if (!answerDispatchGuard.get()) {
                    dispatchAnswer("local-description-throw", failureDetail, "WARN")
                }
            }
        }
    }

    private suspend fun sendAnswerToHost(
        rtcPeer: PeerConnection,
        signalClient: NativePairSignalClient,
        answerMessage: PairSignalMessagePayload,
        pairCode: String
    ) {
        val transportClient = this.signalClient ?: signalClient
        if (manualDisconnect || activePairCode != pairCode) {
            logConnectionReport(
                stage = "answer-send-skipped-stale",
                detail = "Skipping answer publish because the sender session is no longer active for this pair code.",
                severity = "WARN",
                pairCode = pairCode
            )
            return
        }

        logConnectionReport(
            stage = "answer-send-start",
            detail = "Local answer prepared; sending payload to host; ${describePeerState(rtcPeer)}.",
            pairCode = pairCode
        )
        runCatching {
            updateState(
                pairCode = pairCode,
                statusText = "Sending answer to host…",
                connectionState = SenderConnectionState.CONNECTING,
                isStreaming = true,
                errorText = null
            )
        }.onFailure { error ->
            logConnectionReport(
                stage = "answer-send-status-update-failed",
                detail = error.message ?: "Failed to update sender status before answer publish.",
                severity = "WARN",
                pairCode = pairCode
            )
        }
        startPostOfferConnectionTimeout(pairCode)

        try {
            withTimeout(6_000) {
                logConnectionReport(
                    stage = "answer-send-transport-call",
                    detail = "Calling transportClient.send(answerMessage) for session=${answerMessage.sessionId ?: "none"}; payloadType=${answerMessage.type}; ${describePeerState(rtcPeer)}.",
                    pairCode = pairCode
                )
                transportClient.send(answerMessage)
            }
            logConnectionReport(
                stage = "answer-sent",
                detail = "Local answer sent to host; waiting for ICE/connection completion; ${describePeerState(rtcPeer)}.",
                pairCode = pairCode
            )
            runCatching {
                updateState(
                    pairCode = pairCode,
                    statusText = "Answer sent. Finishing secure connection…",
                    connectionState = SenderConnectionState.CONNECTING,
                    isStreaming = true,
                    errorText = null
                )
            }.onFailure { error ->
                logConnectionReport(
                    stage = "answer-send-status-update-failed",
                    detail = error.message ?: "Failed to update sender status after answer publish.",
                    severity = "WARN",
                    pairCode = pairCode
                )
            }
        } catch (error: Throwable) {
            val failureDetail = error.message ?: "Failed to send answer payload."
            logConnectionReport(
                stage = "answer-send-failed",
                detail = failureDetail,
                severity = "ERROR",
                pairCode = pairCode
            )
            runCatching {
                sendSenderErrorSignal(
                    signalClient = signalClient,
                    pairCode = pairCode,
                    stage = "answer-send-failed",
                    detail = failureDetail,
                    severity = "ERROR"
                )
            }
            if (!manualDisconnect) {
                scheduleReconnect("Failed to send answer payload.")
            }
        } finally {
            answerDispatchGuard.set(false)
        }
    }

    private suspend fun sendSenderErrorSignal(
        signalClient: NativePairSignalClient,
        pairCode: String,
        stage: String,
        detail: String,
        severity: String = "WARN"
    ) {
        val payload = buildJsonObject {
            put("stage", stage)
            put("detail", detail)
            put("severity", severity)
        }
        withTimeout(2_500) {
            signalClient.send(
                PairSignalMessagePayload(
                    type = "error",
                    from = "sender",
                    payload = payload,
                    ts = System.currentTimeMillis(),
                    sessionId = activeSessionId,
                )
            )
        }
        logConnectionReport(
            stage = "sender-error-dispatched",
            detail = "Dispatched sender error signal stage=$stage severity=$severity.",
            pairCode = pairCode
        )
    }

    private fun scheduleReconnect(reason: String) {
        val pairCode = activePairCode ?: return
        val hasLinkedSession = peerConnection?.remoteDescription != null ||
            hasReceivedHostOffer ||
            hasReceivedHostSignal ||
            _uiState.value.connectionState == SenderConnectionState.CONNECTED
        if (hasLinkedSession) {
            logConnectionReport(
                stage = "reconnect-skipped-linked-session",
                detail = "Skipped reconnect because sender already has an active linked session.",
                severity = "INFO",
                pairCode = pairCode
            )
            return
        }
        val scheduledSessionId = activeSessionId
        val stickyReconnectSessionId = stickySessionId
        logConnectionReport(
            stage = "reconnect-scheduled",
            detail = "$reason Preserving sender session ${scheduledSessionId ?: stickyReconnectSessionId ?: "none"}.",
            severity = "WARN",
            pairCode = pairCode
        )
        reconnectJob?.cancel()
        updateState(
            pairCode = pairCode,
            statusText = "Connection stalled. Reconnecting…",
            connectionState = SenderConnectionState.CONNECTING,
            isStreaming = true,
            errorText = reason
        )
        updateNotification("Reconnecting native sender…")
        reconnectJob = serviceScope.launch {
            delay(1_500)
            if (manualDisconnect || activePairCode != pairCode) {
                return@launch
            }
            if (scheduledSessionId != null && activeSessionId != scheduledSessionId) {
                logConnectionReport(
                    stage = "reconnect-skipped-session-changed",
                    detail = "Skipped reconnect because a newer sender session became active.",
                    severity = "INFO",
                    pairCode = pairCode
                )
                return@launch
            }
            if (_uiState.value.connectionState == SenderConnectionState.CONNECTED) {
                logConnectionReport(
                    stage = "reconnect-skipped-connected",
                    detail = "Skipped reconnect because sender is already connected.",
                    severity = "INFO",
                    pairCode = pairCode
                )
                return@launch
            }
            if (hasReceivedHostSignal) {
                logConnectionReport(
                    stage = "reconnect-skipped-host-handshake",
                    detail = "Skipped reconnect because the sender is already in an active host handshake.",
                    severity = "INFO",
                    pairCode = pairCode
                )
                return@launch
            }
            if (hasReceivedHostOffer || peerConnection?.remoteDescription != null) {
                logConnectionReport(
                    stage = "reconnect-skipped-negotiated",
                    detail = "Skipped reconnect because sender already negotiated a host offer.",
                    severity = "INFO",
                    pairCode = pairCode
                )
                return@launch
            }
            shutdownSession(notifyStop = false, clearPairCode = false, stopForegroundSession = false)
            if (!manualDisconnect && activePairCode == pairCode) {
                connect(
                    pairCode = pairCode,
                    source = "auto-reconnect",
                    preservedSessionId = scheduledSessionId ?: stickyReconnectSessionId
                )
            }
        }
    }

    private suspend fun disconnectAndStop() {
        logConnectionReport(
            stage = "manual-disconnect",
            detail = "Sender disconnect requested from app UI."
        )
        manualDisconnect = true
        activePairCode = null
        stickySessionId = null
        clearPersistedSession()
        shutdownSession(notifyStop = true)
        stopForeground(STOP_FOREGROUND_REMOVE)
        stopSelf()
    }

    private suspend fun shutdownSession(
        notifyStop: Boolean,
        clearPairCode: Boolean = true,
        stopForegroundSession: Boolean = false
    ) {
        val currentSignalClient: NativePairSignalClient?
        val stopSessionId: String?
        val activePeerConnection: PeerConnection?

        sessionMutex.withLock {
            readyAnnouncementJob?.cancel()
            readyAnnouncementJob = null
            offerTimeoutJob?.cancel()
            offerTimeoutJob = null
            postOfferConnectionTimeoutJob?.cancel()
            postOfferConnectionTimeoutJob = null
            hasReceivedHostOffer = false
            hasReceivedHostSignal = false
            hasLoggedInboundIce = false
            hasLoggedOutboundIce = false
            signalSequence = 0
            localIceSequence = 0
            stopSessionId = activeSessionId
            activeSessionId = null
            activeHostSessionId = null
            reconnectJob?.cancel()
            reconnectJob = null
            signalTransportRestartJob?.cancel()
            signalTransportRestartJob = null
            statusJob?.cancel()
            statusJob = null
            statusChannel = null

            currentSignalClient = signalClient
            signalClient = null
            pendingRemoteIce.clear()
            videoSender = null
            activePeerConnection = peerConnection
            peerConnection = null

            runCatching { videoCapturer?.stopCapture() }
            runCatching { videoCapturer?.dispose() }
            videoCapturer = null

            videoTrack?.let { track ->
                previewRenderers.forEach { renderer ->
                    track.removeSink(renderer)
                }
                track.dispose()
            }
            videoTrack = null

            runCatching { surfaceTextureHelper?.dispose() }
            surfaceTextureHelper = null
            runCatching { videoSource?.dispose() }
            videoSource = null

            if (clearPairCode) {
                activePairCode = null
                stickySessionId = null
                clearPersistedSession()
            }

            updateState(
                pairCode = if (clearPairCode) "" else activePairCode.orEmpty(),
                statusText = "Disconnected",
                connectionState = SenderConnectionState.DISCONNECTED,
                isStreaming = false,
                errorText = null
            )
            releaseWakeLock()

            if (stopForegroundSession) {
                stopForeground(STOP_FOREGROUND_REMOVE)
            } else {
                updateNotification("Native sender idle")
            }
        }

        if (notifyStop && currentSignalClient != null) {
            runCatching {
                currentSignalClient.send(
                    PairSignalMessagePayload(
                        type = "stop",
                        from = "sender",
                        ts = System.currentTimeMillis(),
                        sessionId = stopSessionId
                    )
                )
            }
        }
        answerDispatchGuard.set(false)
        runCatching { currentSignalClient?.close() }
        runCatching { activePeerConnection?.dispose() }
    }

    private fun attachPreviewRenderer(renderer: SurfaceViewRenderer) {
        if (previewRenderers.contains(renderer)) return
        val currentEglBase = eglBase ?: return
        renderer.init(currentEglBase.eglBaseContext, null)
        renderer.setScalingType(RendererCommon.ScalingType.SCALE_ASPECT_FILL)
        renderer.setMirror(false)
        renderer.setEnableHardwareScaler(true)
        previewRenderers += renderer
        videoTrack?.addSink(renderer)
        _uiState.value = _uiState.value.copy(previewAttached = true)
    }

    private fun detachPreviewRenderer(renderer: SurfaceViewRenderer) {
        videoTrack?.removeSink(renderer)
        previewRenderers -= renderer
        renderer.clearImage()
        renderer.release()
        _uiState.value = _uiState.value.copy(previewAttached = previewRenderers.isNotEmpty())
    }

    private fun attachTrackToPreviews(track: VideoTrack) {
        previewRenderers.forEach { renderer ->
            track.addSink(renderer)
        }
    }

    private fun acquireWakeLock() {
        if (powerWakeLock?.isHeld == true) return
        val powerManager = getSystemService(Context.POWER_SERVICE) as PowerManager
        powerWakeLock = powerManager.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "tdiab:camera-sender").apply {
            setReferenceCounted(false)
            acquire()
        }
    }

    private fun releaseWakeLock() {
        powerWakeLock?.takeIf { it.isHeld }?.release()
        powerWakeLock = null
    }

    private fun buildLegacyIceServers(): List<PeerConnection.IceServer> {
        val servers = mutableListOf(
            PeerConnection.IceServer.builder("stun:stun.l.google.com:19302").createIceServer(),
            PeerConnection.IceServer.builder("stun:stun1.l.google.com:19302").createIceServer()
        )
        if (BuildConfig.TURN_URL.isNotBlank()) {
            servers += PeerConnection.IceServer.builder(BuildConfig.TURN_URL)
                .setUsername(BuildConfig.TURN_USERNAME)
                .setPassword(BuildConfig.TURN_CREDENTIAL)
                .createIceServer()
        }
        return servers
    }

    private fun logSelectedCandidatePair(stage: String, connectionState: String, peer: PeerConnection?) {
        val currentPeer = peer ?: return
        currentPeer.getStats { report ->
            val summary = summarizeSelectedCandidatePair(report) ?: return@getStats
            logConnectionReport(
                stage = stage,
                detail = "Selected candidate pair observed after $connectionState; $summary; ${describePeerState(currentPeer)}.",
                pairCode = activePairCode
            )
        }
    }

    private fun updateState(
        pairCode: String = _uiState.value.pairCode,
        statusText: String = _uiState.value.statusText,
        connectionState: SenderConnectionState = _uiState.value.connectionState,
        isStreaming: Boolean = _uiState.value.isStreaming,
        errorText: String? = _uiState.value.errorText
    ) {
        _uiState.value = _uiState.value.copy(
            pairCode = pairCode,
            statusText = statusText,
            connectionState = connectionState,
            isStreaming = isStreaming,
            errorText = errorText
        )
        updateNotification(
            when (connectionState) {
                SenderConnectionState.CONNECTED -> "Native stream live"
                SenderConnectionState.CONNECTING -> statusText
                SenderConnectionState.DISCONNECTED -> "Native sender idle"
            }
        )
    }

    private fun ensureNotificationChannel() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
        val channel = NotificationChannel(
            NOTIFICATION_CHANNEL_ID,
            "TDTV camera sender",
            NotificationManager.IMPORTANCE_LOW
        ).apply {
            description = "Keeps the native TDTV phone camera sender alive while broadcasting."
        }
        notificationManager?.createNotificationChannel(channel)
    }

    private fun buildNotification(contentText: String): Notification {
        val openAppIntent = PendingIntent.getActivity(
            this,
            0,
            Intent(this, CameraSenderActivity::class.java).apply {
                flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
            },
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
        val stopIntent = PendingIntent.getService(
            this,
            1,
            Intent(this, CameraSenderService::class.java).apply {
                action = ACTION_DISCONNECT
            },
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
        return NotificationCompat.Builder(this, NOTIFICATION_CHANNEL_ID)
            .setSmallIcon(android.R.drawable.presence_video_online)
            .setContentTitle("TDTV native camera sender")
            .setContentText(contentText)
            .setContentIntent(openAppIntent)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .addAction(android.R.drawable.ic_media_pause, "Stop", stopIntent)
            .build()
    }

    private fun updateNotification(contentText: String) {
        notificationManager?.notify(NOTIFICATION_ID, buildNotification(contentText))
    }

    private fun startReadyAnnouncements(signalClient: NativePairSignalClient, pairCode: String) {
        readyAnnouncementJob?.cancel()
        readyAnnouncementJob = serviceScope.launch {
            var announceCount = 0
            while (!manualDisconnect &&
                !hasReceivedHostSignal &&
                !hasReceivedHostOffer &&
                activePairCode == pairCode
            ) {
                try {
                    signalClient.send(
                        PairSignalMessagePayload(
                            type = "ready",
                            from = "sender",
                            ts = System.currentTimeMillis(),
                            sessionId = activeSessionId
                        )
                    )
                    announceCount += 1
                    if (announceCount == 1) {
                        logConnectionReport(
                            stage = "ready-sent",
                            detail = "Ready signal sent; waiting for host offer.",
                            pairCode = pairCode
                        )
                    }
                } catch (error: Throwable) {
                    logConnectionReport(
                        stage = "ready-send-failed",
                        detail = error.message ?: "Failed to send ready signal.",
                        severity = "WARN",
                        pairCode = pairCode
                    )
                    if (!manualDisconnect) {
                        scheduleReconnect("Failed to send ready signal.")
                    }
                    return@launch
                }
                delay(2_500)
            }
        }
    }

    private fun startOfferTimeoutMonitor(pairCode: String) {
        offerTimeoutJob?.cancel()
        offerTimeoutJob = serviceScope.launch {
            delay(18_000)
            if (!manualDisconnect &&
                !hasReceivedHostSignal &&
                !hasReceivedHostOffer &&
                activePairCode == pairCode
            ) {
                logConnectionReport(
                    stage = "offer-timeout",
                    detail = "No host offer received after waiting for signaling handshake.",
                    severity = "WARN",
                    pairCode = pairCode
                )
                updateState(
                    pairCode = pairCode,
                    statusText = "Waiting for host offer…",
                    connectionState = SenderConnectionState.CONNECTING,
                    isStreaming = true,
                    errorText = "Still waiting for host offer. Confirm host broadcast pairing is active."
                )
            }
        }
    }

    private fun startPostOfferConnectionTimeout(pairCode: String) {
        postOfferConnectionTimeoutJob?.cancel()
        postOfferConnectionTimeoutJob = serviceScope.launch {
            delay(20_000)
            if (!manualDisconnect &&
                !hasReceivedHostSignal &&
                activePairCode == pairCode &&
                _uiState.value.connectionState != SenderConnectionState.CONNECTED
            ) {
                logConnectionReport(
                    stage = "post-offer-timeout",
                    detail = "Offer/answer exchange happened, but peer connection did not reach CONNECTED.",
                    severity = "WARN",
                    pairCode = pairCode
                )
            }
        }
    }

    private fun claimConnectStartup(pairCode: String): Boolean {
        synchronized(connectStartupLock) {
            if (startupPairCode == pairCode) {
                return false
            }
            startupPairCode = pairCode
            return true
        }
    }

    private fun releaseConnectStartup(pairCode: String) {
        synchronized(connectStartupLock) {
            if (startupPairCode == pairCode) {
                startupPairCode = null
            }
        }
    }

    private fun logConnectionReport(
        stage: String,
        detail: String,
        severity: String = "INFO",
        pairCode: String? = activePairCode
    ) {
        ApplicationReportHub.recordConnection(
            pairCode = pairCode,
            stage = stage,
            detail = detail,
            severity = severity
        )
    }

    private fun restoreStickySessionFromStorage() {
        val storedPairCode = senderPrefs.getString(KEY_PAIR_CODE, null)
        val storedSessionId = senderPrefs.getString(KEY_SESSION_ID, null)
        if (!storedPairCode.isNullOrBlank() && !storedSessionId.isNullOrBlank()) {
            stickySessionId = storedSessionId
            activePairCode = storedPairCode
        }
    }

    private fun persistStickySession(pairCode: String, sessionId: String) {
        senderPrefs.edit()
            .putString(KEY_PAIR_CODE, pairCode)
            .putString(KEY_SESSION_ID, sessionId)
            .commit()
    }

    private fun clearPersistedSession() {
        senderPrefs.edit()
            .remove(KEY_PAIR_CODE)
            .remove(KEY_SESSION_ID)
            .commit()
    }

    companion object {
        private const val NOTIFICATION_CHANNEL_ID = "tdiab-camera-sender"
        private const val NOTIFICATION_ID = 4307
        private const val SENDER_PREFS_NAME = "tdiab_sender_service_prefs"
        private const val KEY_PAIR_CODE = "sender_pair_code"
        private const val KEY_SESSION_ID = "sender_session_id"
        const val ACTION_CONNECT = "com.promethean.tdiab.action.CONNECT_NATIVE_SENDER"
        const val ACTION_DISCONNECT = "com.promethean.tdiab.action.DISCONNECT_NATIVE_SENDER"
        const val EXTRA_PAIR_CODE = "pair_code"

        fun startSender(context: Context, pairCode: String) {
            ContextCompat.startForegroundService(
                context,
                Intent(context, CameraSenderService::class.java).apply {
                    action = ACTION_CONNECT
                    putExtra(EXTRA_PAIR_CODE, pairCode)
                }
            )
        }

        fun stopSender(context: Context) {
            context.startService(
                Intent(context, CameraSenderService::class.java).apply {
                    action = ACTION_DISCONNECT
                }
            )
        }
    }
}

private fun JsonObject.toIceCandidate(): IceCandidate? {
    val candidate = this["candidate"]?.jsonPrimitive?.content ?: return null
    val sdpMid = this["sdpMid"]?.takeUnless { it is JsonNull }?.jsonPrimitive?.content
    val sdpMLineIndex = this["sdpMLineIndex"]?.jsonPrimitive?.int ?: return null
    return IceCandidate(sdpMid, sdpMLineIndex, candidate)
}

private fun candidateType(candidateSdp: String?): String {
    val match = Regex("\\btyp\\s+([a-z0-9]+)", RegexOption.IGNORE_CASE).find(candidateSdp.orEmpty())
    return match?.groupValues?.getOrNull(1)?.lowercase() ?: "unknown"
}

private fun candidateProtocol(candidateSdp: String?): String {
    val match = Regex("^candidate:[^\\s]+\\s+\\d+\\s+([a-z0-9]+)", RegexOption.IGNORE_CASE).find(candidateSdp.orEmpty())
    return match?.groupValues?.getOrNull(1)?.lowercase() ?: "unknown"
}

private fun describeIceCandidate(candidate: IceCandidate): String {
    val type = candidateType(candidate.sdp)
    val protocol = candidateProtocol(candidate.sdp)
    return "candidateType=$type; protocol=$protocol; relay=${type == "relay"}"
}

private fun selectedCandidateType(report: RTCStats?): String {
    val value = report?.members?.get("candidateType")
    return value as? String ?: "unknown"
}

private fun selectedCandidateProtocol(report: RTCStats?): String {
    val value = report?.members?.get("protocol")
    return value as? String ?: "unknown"
}

private fun summarizeSelectedCandidatePair(report: RTCStatsReport): String? {
    val stats = report.statsMap
    val transport = stats.values.firstOrNull { stat ->
        stat.type == "transport" && stat.members["selectedCandidatePairId"] is String
    }
    val selectedPairId = transport?.members?.get("selectedCandidatePairId") as? String
        ?: stats.values.firstOrNull { stat ->
            stat.type == "candidate-pair" &&
                stat.members["state"] == "succeeded" &&
                stat.members["nominated"] == true
        }?.id
        ?: return null

    val candidatePair = stats[selectedPairId] ?: return null
    val localCandidateId = candidatePair.members["localCandidateId"] as? String
    val remoteCandidateId = candidatePair.members["remoteCandidateId"] as? String
    val localCandidate = localCandidateId?.let { stats[it] }
    val remoteCandidate = remoteCandidateId?.let { stats[it] }
    val localType = selectedCandidateType(localCandidate)
    val remoteType = selectedCandidateType(remoteCandidate)
    val protocol = selectedCandidateProtocol(localCandidate)
    val pairState = candidatePair.members["state"] as? String ?: "unknown"
    val relaySelected = localType == "relay" || remoteType == "relay"

    return "selectedPair local=$localType; remote=$remoteType; protocol=$protocol; state=$pairState; relay=$relaySelected"
}

private fun describePeerState(peer: PeerConnection?): String {
    if (peer == null) return "peer=null"
    return "signaling=${peer.signalingState().name.lowercase()}; connection=${peer.connectionState().name.lowercase()}; ice=${peer.iceConnectionState().name.lowercase()}"
}

private fun SessionDescription.Type.canonicalForm(): String = when (this) {
    SessionDescription.Type.OFFER -> "offer"
    SessionDescription.Type.PRANSWER -> "pranswer"
    SessionDescription.Type.ANSWER -> "answer"
    SessionDescription.Type.ROLLBACK -> "rollback"
}

private suspend fun PeerConnection.setRemoteDescriptionAwait(description: SessionDescription) {
    suspendCancellableCoroutine { continuation ->
        setRemoteDescription(object : SdpObserver {
            override fun onCreateSuccess(sessionDescription: SessionDescription?) = Unit
            override fun onSetSuccess() {
                continuation.resume(Unit)
            }

            override fun onCreateFailure(error: String?) = Unit
            override fun onSetFailure(error: String?) {
                continuation.resumeWithException(IllegalStateException(error ?: "Remote description failed."))
            }
        }, description)
    }
}

private suspend fun PeerConnection.setLocalDescriptionAwait(description: SessionDescription) {
    suspendCancellableCoroutine { continuation ->
        setLocalDescription(object : SdpObserver {
            override fun onCreateSuccess(sessionDescription: SessionDescription?) = Unit
            override fun onSetSuccess() {
                continuation.resume(Unit)
            }

            override fun onCreateFailure(error: String?) = Unit
            override fun onSetFailure(error: String?) {
                continuation.resumeWithException(IllegalStateException(error ?: "Local description failed."))
            }
        }, description)
    }
}

private suspend fun PeerConnection.createAnswerAwait(): SessionDescription {
    return suspendCancellableCoroutine { continuation ->
        createAnswer(object : SdpObserver {
            override fun onCreateSuccess(sessionDescription: SessionDescription?) {
                if (sessionDescription == null) {
                    continuation.resumeWithException(IllegalStateException("Answer description was empty."))
                    return
                }
                continuation.resume(sessionDescription)
            }

            override fun onSetSuccess() = Unit
            override fun onCreateFailure(error: String?) {
                continuation.resumeWithException(IllegalStateException(error ?: "Create answer failed."))
            }

            override fun onSetFailure(error: String?) = Unit
        }, MediaConstraints())
    }
}
