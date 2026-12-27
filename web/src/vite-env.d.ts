/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_TDTV_PUBLIC_BUILD?: string;
  readonly VITE_APP_ENV?: 'development' | 'staging' | 'production';
  readonly VITE_TDTV_PUBLIC_ORIGIN?: string;
  readonly VITE_WEB_PUSH_PUBLIC_KEY?: string;
  readonly VITE_PORTAL_TARGET?: 'app' | 'directors' | 'admin' | 'tdtv' | 'players';
}
