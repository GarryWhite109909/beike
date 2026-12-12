import { ClassicHomePage } from '../classic-home';
import { MATERIAL_DOCUMENT_UPLOAD_LIMIT } from '@/lib/server/materials/upload-limits';

export default function ClassicPage() {
  return <ClassicHomePage maxDocumentBytes={MATERIAL_DOCUMENT_UPLOAD_LIMIT} />;
}
