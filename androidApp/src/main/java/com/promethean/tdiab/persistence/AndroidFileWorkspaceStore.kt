package com.promethean.tdiab.persistence

import android.content.Context
import com.promethean.tdiab.domain.DomainError
import com.promethean.tdiab.domain.DomainResult
import com.promethean.tdiab.domain.WorkspaceSnapshot
import com.promethean.tdiab.domain.WorkspaceStore
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import kotlinx.serialization.decodeFromString
import kotlinx.serialization.encodeToString
import kotlinx.serialization.SerializationException
import kotlinx.serialization.json.Json
import java.io.File
import java.io.FileOutputStream
import java.io.IOException

class AndroidFileWorkspaceStore(context: Context) : WorkspaceStore {
    private val file = File(context.filesDir, "tdiab-workspace.json")
    private val temporaryFile = File(context.filesDir, "tdiab-workspace.json.tmp")
    private val writeMutex = Mutex()
    private var unreadableExistingSnapshot = false
    private var workspaceLoadedSuccessfully = false
    private val json = Json {
        prettyPrint = true
        encodeDefaults = true
        ignoreUnknownKeys = true
        classDiscriminator = "type"
    }

    override suspend fun load(): DomainResult<WorkspaceSnapshot> {
        return writeMutex.withLock {
            withContext(Dispatchers.IO) {
                try {
                    if (!file.exists()) {
                        unreadableExistingSnapshot = false
                        workspaceLoadedSuccessfully = true
                        DomainResult.Success(WorkspaceSnapshot())
                    } else {
                        val snapshot = json.decodeFromString<WorkspaceSnapshot>(file.readText())
                        unreadableExistingSnapshot = false
                        workspaceLoadedSuccessfully = true
                        DomainResult.Success(snapshot)
                    }
                } catch (error: IOException) {
                    unreadableExistingSnapshot = true
                    workspaceLoadedSuccessfully = false
                    DomainResult.Failure(DomainError.InvalidImport("Unable to load workspace snapshot: ${error.message}"))
                } catch (error: SerializationException) {
                    unreadableExistingSnapshot = true
                    workspaceLoadedSuccessfully = false
                    DomainResult.Failure(DomainError.InvalidImport("Unable to decode workspace snapshot: ${error.message}"))
                } catch (error: SecurityException) {
                    unreadableExistingSnapshot = true
                    workspaceLoadedSuccessfully = false
                    DomainResult.Failure(DomainError.InvalidImport("Unable to access workspace snapshot: ${error.message}"))
                }
            }
        }
    }

    override suspend fun save(snapshot: WorkspaceSnapshot): DomainResult<Unit> {
        return writeMutex.withLock {
            withContext(Dispatchers.IO) {
                if (!workspaceLoadedSuccessfully) {
                    return@withContext DomainResult.Failure(
                        DomainError.InvalidImport("Workspace has not loaded successfully; refusing to overwrite saved data.")
                    )
                }
                if (unreadableExistingSnapshot) {
                    return@withContext DomainResult.Failure(
                        DomainError.InvalidImport("Existing workspace data is unreadable; refusing to overwrite it.")
                    )
                }
                try {
                    FileOutputStream(temporaryFile).use { output ->
                        output.write(json.encodeToString(snapshot).toByteArray(Charsets.UTF_8))
                        output.fd.sync()
                    }
                    if (!temporaryFile.renameTo(file)) {
                        throw IOException("Unable to atomically replace workspace snapshot.")
                    }
                    DomainResult.Success(Unit)
                } catch (error: IOException) {
                    DomainResult.Failure(DomainError.StorageLimitReached("Unable to persist workspace snapshot: ${error.message}"))
                } catch (error: SerializationException) {
                    DomainResult.Failure(DomainError.InvalidImport("Unable to encode workspace snapshot: ${error.message}"))
                } catch (error: SecurityException) {
                    DomainResult.Failure(DomainError.StorageLimitReached("Unable to access workspace storage: ${error.message}"))
                } finally {
                    if (temporaryFile.exists()) temporaryFile.delete()
                }
            }
        }
    }
}
