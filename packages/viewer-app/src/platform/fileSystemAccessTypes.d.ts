/**
 * The File System Access API (showDirectoryPicker/showOpenFilePicker, and the permission methods
 * on FileSystemHandle) is implemented by Chromium browsers but isn't part of TypeScript's bundled
 * lib.dom.d.ts -- these augment the handle/iterator interfaces lib.dom.d.ts already declares with
 * just the pieces this app uses. Always feature-detect at runtime (isFileSystemAccessSupported)
 * before calling any of these; they don't exist in Firefox/Safari or in Electron's chromium build
 * running from file://.
 */

export {};

declare global {
  type FileSystemPermissionState = 'granted' | 'denied' | 'prompt';

  interface FileSystemHandlePermissionDescriptor {
    mode?: 'read' | 'readwrite';
  }

  interface FileSystemHandle {
    queryPermission(descriptor?: FileSystemHandlePermissionDescriptor): Promise<FileSystemPermissionState>;
    requestPermission(descriptor?: FileSystemHandlePermissionDescriptor): Promise<FileSystemPermissionState>;
  }

  interface Window {
    showDirectoryPicker?(options?: { id?: string; mode?: 'read' | 'readwrite' }): Promise<FileSystemDirectoryHandle>;
    showOpenFilePicker?(options?: {
      multiple?: boolean;
    }): Promise<FileSystemFileHandle[]>;
  }

  interface DataTransferItem {
    getAsFileSystemHandle?(): Promise<FileSystemHandle | null>;
  }
}
