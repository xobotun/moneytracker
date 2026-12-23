// Types of the vendored IDBBatchAtomicVFS.js (MTKR-388), for the code and tests that import it.
// wa-sqlite's own VFS.Base types its buffers as `{ size, value }`; at run time they are
// Uint8Arrays, and a method SQLite would call through Asyncify returns its Promise when called
// directly (VFS.Base.handleAsync), which is how the tests call them.

export interface IDBBatchAtomicVFSOptions {
  durability?: 'default' | 'strict' | 'relaxed'
  purge?: 'deferred' | 'manual'
  purgeAtLeast?: number
}

export class IDBBatchAtomicVFS {
  constructor(idbDatabaseName?: string, options?: IDBBatchAtomicVFSOptions)
  name: string
  close(): Promise<void>
  xOpen(name: string | null, fileId: number, flags: number, pOutFlags: DataView): number | Promise<number>
  xClose(fileId: number): number | Promise<number>
  xRead(fileId: number, pData: Uint8Array, iOffset: number): number | Promise<number>
  xWrite(fileId: number, pData: Uint8Array, iOffset: number): number | Promise<number>
  xTruncate(fileId: number, iSize: number): number
  xSync(fileId: number, flags: number): number | Promise<number>
  xFileSize(fileId: number, pSize64: DataView): number
  xAccess(name: string, flags: number, pResOut: DataView): number | Promise<number>
  xDelete(name: string, syncDir: number): number | Promise<number>
}
