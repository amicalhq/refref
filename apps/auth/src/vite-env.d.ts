/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_CORE_URL?: string;
  readonly VITE_APP_URL?: string;
  readonly VITE_TRUSTED_ORIGINS?: string;
  readonly VITE_ENABLE_PASSWORD_AUTH?: string;
}
