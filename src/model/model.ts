export interface FileInfo {
  name: string;
  isDir: boolean;
  isFile: boolean;
  len: number;
  createTime: number;
}

export interface Firmware {
  size?: string;
  bytes?: number;
  check: boolean;
  path: string;
  address: string;
}
