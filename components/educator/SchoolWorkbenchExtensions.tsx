'use client';

import { BarChart3, Blocks, FlaskConical, GalleryHorizontalEnd } from 'lucide-react';
import { WorkbenchShellExtensionsProvider } from '@/lib/workbench/shell-extensions';
import { LearningPlazaPage } from './LearningPlazaPage';
import { MarketPage } from './MarketPage';
import { SchoolReportsPage } from './SchoolReportsPage';

export function SchoolWorkbenchExtensions({ children }: { children: React.ReactNode }) {
  return (
    <WorkbenchShellExtensionsProvider
      value={{
        navItems: [
          {
            id: 'plaza',
            label: '开源学习广场',
            group: '资源',
            icon: GalleryHorizontalEnd,
            render: (onLeave) => (
              <LearningPlazaPage
                onLeave={onLeave}
                onStart={(prompt) => {
                  window.dispatchEvent(new CustomEvent('zhixu:start-prompt', { detail: prompt }));
                }}
              />
            ),
          },
          {
            id: 'experiments',
            label: '交互实验工厂',
            group: '资源',
            icon: FlaskConical,
            render: () => (
              <iframe
                title="交互实验工厂"
                className="min-h-0 w-full flex-1 border-0"
                src="/learning-plaza/experiment-studio.html"
                sandbox="allow-scripts allow-downloads"
              />
            ),
          },
          {
            id: 'market',
            label: '插件与技能市场',
            group: '管理',
            icon: Blocks,
            render: () => <MarketPage />,
          },
          {
            id: 'school-reports',
            label: '校本数据看板',
            group: '管理',
            icon: BarChart3,
            render: () => <SchoolReportsPage />,
          },
        ],
      }}
    >
      {children}
    </WorkbenchShellExtensionsProvider>
  );
}
