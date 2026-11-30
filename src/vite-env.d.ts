/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_SONARA_API_URL?: string;
  readonly VITE_SONARA_API_TOKEN?: string;
  readonly VITE_SONARA_PRESET?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
