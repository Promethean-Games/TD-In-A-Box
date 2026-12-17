/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_TDTV_PUBLIC_BUILD?: string;
  readonly VITE_PORTAL_TARGET?: 'directors' | 'admin';
}
