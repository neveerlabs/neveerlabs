export type Language = "en" | "zh";

export type ProjectPlatform =
  | "web"
  | "mobile application"
  | "desktop application"
  | "cli"
  | "other";

export type LocalizedText = Record<Language, string>;

export interface ProjectContributor {
  id: string;
  name: string;
  url?: string | null;
}

export interface ReleaseAsset {
  name: string;
  url: string;
  size?: number | null;
  contentType?: string | null;
  provider?: "b2" | "supabase" | "supabase-b" | null;
  objectKey?: string | null;
}

export interface ProjectChangelog {
  id: string;
  project_id: string;
  title: string;
  version: string;
  release: "latest" | "pre-release" | "none";
  description: LocalizedText;
  contributors?: ProjectContributor[] | null;
  media: string[];
  assets?: ReleaseAsset[] | null;
  released_at: string;
  assets_provider?: string | null;
  assets_migrated_at?: string | null;
}

export interface Project {
  id: string;
  name: string;
  visibility: "public" | "private" | null;
  platform: ProjectPlatform[] | null;
  description: LocalizedText;
  tech_stack: string[] | null;
  keyword: string[] | null;
  contributors: ProjectContributor[] | null;
  primary_media: string | null;
  media: string[];
  url: string | null;
  license_name?: string | null;
  license_file_name?: string | null;
  license_url?: string | null;
  created_at: string;
  completed_at: string | null;
  sort_order: number;
  footer_pin_order: number | null;
  changelogs: ProjectChangelog[];
}
