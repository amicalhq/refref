/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_CORE_URL?: string;
  readonly VITE_API_URL?: string;
  readonly VITE_AUTH_APP_URL?: string;
  readonly VITE_REFER_URL?: string;
  readonly VITE_ASSETS_URL?: string;
  readonly VITE_ENABLE_PASSWORD_AUTH?: string;
}
