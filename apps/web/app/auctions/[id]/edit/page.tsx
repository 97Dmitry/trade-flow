import { LotEditor } from '../../lot-editor';
export default async function Edit({ params }: { params: Promise<{ id: string }> }) {
  return <LotEditor id={(await params).id} />;
}
