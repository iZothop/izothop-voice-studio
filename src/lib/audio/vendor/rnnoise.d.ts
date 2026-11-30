declare function createRNNWasmModule(opts?: {
  locateFile?: (path: string, prefix?: string) => string;
}): Promise<unknown>;
export default createRNNWasmModule;
