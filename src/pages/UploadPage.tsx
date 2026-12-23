import { UploadManager } from '../components/cloud/UploadManager';
import { PageHeader } from '../components/layout/PageHeader';

export default function UploadPage() {
  return (
    <div>
      <PageHeader
        eyebrow="Cloud"
        title="Upload songs"
        subtitle="Files upload privately to your library. Metadata and artwork colours are read on this device; quota is reserved before the first byte is sent."
      />
      <div className="mt-6">
        <UploadManager />
      </div>
    </div>
  );
}
