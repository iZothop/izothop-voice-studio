import { Capacitor, registerPlugin } from "@capacitor/core";

type SonaraFilesPlugin = {
  writeDocument(options: {
    name: string;
    data: string;
    mime: string;
  }): Promise<{ uri: string; path: string }>;
};

const SonaraFiles = registerPlugin<SonaraFilesPlugin>("SonaraFiles");

export async function writePublicDocument(
  name: string,
  dataBase64: string,
  mime: string,
): Promise<{ uri: string; path: string } | null> {
  if (!Capacitor.isNativePlatform()) return null;
  try {
    return await SonaraFiles.writeDocument({ name, data: dataBase64, mime });
  } catch {
    return null;
  }
}

export { SonaraFiles };
