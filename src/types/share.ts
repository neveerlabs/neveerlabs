export interface ShareFile {
  name: string;
  url: string;
  size: number;
  contentType: string;
  path: string;
}

export interface ShareRow {
  id: string;
  title: string;
  files: ShareFile[];
  expires_at: string;
  created_at: string;
}

export interface ShareDraft {
  id: string;
  title: string;
  files: ShareFile[];
  expiresAt: string;
}
