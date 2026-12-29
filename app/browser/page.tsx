import { BrowserWorkspace } from '@/components/browser/BrowserWorkspace';

export const dynamic = 'force-dynamic';

export default function BrowserPage() {
  return (
    <main className="flex h-[100dvh] w-full overflow-hidden bg-background">
      <BrowserWorkspace />
    </main>
  );
}
