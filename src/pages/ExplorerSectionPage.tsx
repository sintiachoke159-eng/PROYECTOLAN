import React from 'react';
import { DownloadsExplorerView } from '../components/explorer/DownloadsExplorerView';
import { ExplorerFolderContent } from '../components/explorer/ExplorerFolderContent';
import { LocalDriveCView } from '../components/explorer/LocalDriveCView';
import { VideosExplorerView } from '../components/explorer/VideosExplorerView';
import {
  EXPLORER_ITEMS,
  type WindowsExplorerItemId,
} from '../components/WindowsExplorerNav';

interface ExplorerSectionPageProps {
  folder: string;
  sub?: string;
}

export const ExplorerSectionPage: React.FC<ExplorerSectionPageProps> = ({ folder, sub }) => {
  if (folder === 'drive-c') {
    return <LocalDriveCView initialSub={sub} />;
  }

  if (folder === 'downloads') {
    return <DownloadsExplorerView initialSub={sub} />;
  }

  if (folder === 'videos') {
    return (
      <div className="min-h-full w-full bg-[#060606] p-6 sm:p-8 flex flex-col">
        <VideosExplorerView initialSub={sub} />
      </div>
    );
  }

  const item =
    EXPLORER_ITEMS.find((entry) => entry.id === (folder as WindowsExplorerItemId)) ||
    EXPLORER_ITEMS[0];

  return (
    <div className="min-h-full w-full bg-[#060606] p-6 sm:p-8 flex flex-col">
      <ExplorerFolderContent folder={item.id} sub={sub} />
    </div>
  );
};
