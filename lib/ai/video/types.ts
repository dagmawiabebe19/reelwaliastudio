export type VideoReferenceImage = {
  label: string;
  bucket: string;
  storagePath: string;
  signedUrl?: string | null;
};
