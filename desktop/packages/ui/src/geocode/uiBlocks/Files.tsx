import React from 'react';

import { MarkdownPresentationContext } from '@/components/chat/markdown/MarkdownPresentationContext';
import type { BlockValue } from '@/components/chat/uiBlocks/catalog';
import { useOpenAttachment } from '@/components/chat/message/useOpenAttachment';
import { Icon } from '@/components/icon/Icon';
import { FileTypeIcon } from '@/components/icons/FileTypeIcon';
import { toast } from '@/components/ui';
import { Button } from '@/components/ui/button';
import { RuntimeAPIContext } from '@/contexts/runtimeAPIContext';
import { useEffectiveDirectory } from '@/hooks/useEffectiveDirectory';
import { useI18n } from '@/lib/i18n';
import { cn, getRevealLabelKey } from '@/lib/utils';
import { useDirectoryStore } from '@/stores/useDirectoryStore';
import { props } from './catalog';
import { fileIsMissing, folderLabel, groupFiles, type FileGroup, type ListedFile } from './fileGroups';
import { entrance, useEntrance } from './motion';
import { uiBlockText } from './text';
import { useProps } from './useProps';

/** The files of `paths` the server says are not there, asked once the block is finished. */
function useMissing(paths: string[], directory: string | undefined, finished: boolean): ReadonlySet<string> {
  const [missing, setMissing] = React.useState<ReadonlySet<string>>(new Set());
  // Asked again only when the paths change, not at every render that builds them anew.
  const key = JSON.stringify(paths);
  const latest = React.useRef(paths);
  latest.current = paths;
  React.useEffect(() => {
    if (!finished || key === '[]') return;
    let live = true;
    void Promise.all(latest.current.map(async (path) => ((await fileIsMissing(path, directory)) ? [path] : []))).then((found) => {
      if (live) setMissing(new Set(found.flat()));
    });
    return () => {
      live = false;
    };
  }, [directory, finished, key]);
  return missing;
}

type RowProps = { file: ListedFile; missing: boolean; indented: boolean; delay: number; mode: 'enter' | 'still' };

const fileIcon = (file: ListedFile, missing: boolean) => <FileTypeIcon filePath={file.path} className={cn('h-[1.125rem] w-[1.125rem]', missing && 'opacity-45')} />;
// Its whole path on hover, as the name alone is cut short and a single folder has no heading to say where it is.
const fileName = (file: ListedFile, missing: boolean) => <span title={file.path} className={cn('min-w-0 max-w-[45%] shrink-0 truncate font-semibold', missing && 'opacity-45')}>{file.name}</span>;
const rowLead = (indented: boolean) => cn('flex min-w-0 flex-1 items-center gap-2.5 py-1.5', indented ? 'ps-7' : 'ps-2');

function FileRow({ file, missing, indented, delay, mode }: RowProps) {
  const { t, locale } = useI18n();
  const text = uiBlockText(locale);
  const open = useOpenAttachment(undefined);
  const files = React.useContext(RuntimeAPIContext)?.files;
  const row = entrance(mode, 'gc-rise', delay);
  const icon = fileIcon(file, missing);
  const name = fileName(file, missing);
  const lead = rowLead(indented);
  if (missing) {
    return (
      <div className={cn('flex rounded-md pe-1.5', row.className)} style={row.style}>
        <div className={lead}>
          {icon}
          {name}
          <span className="min-w-0 flex-1 truncate typography-meta text-[var(--status-error)]">{text.fileMissing}</span>
        </div>
      </div>
    );
  }
  const reveal = files?.revealPath && (() => {
    void files.revealPath?.(file.path).catch(() => toast.error(t('sidebarFilesTree.toast.revealFailed')));
  });
  const label = t(getRevealLabelKey());
  // The row opens the file and the folder icon beside it shows it: two buttons side by side, not one in the other.
  return (
    <div className={cn('flex items-center rounded-md pe-1.5 hover:bg-[var(--interactive-hover)]', row.className)} style={row.style}>
      <button
        type="button"
        title={file.note}
        onClick={() => open({ kind: 'file', path: file.path })}
        className={cn(lead, 'cursor-pointer rounded-md text-start outline-none focus-visible:ring-2 focus-visible:ring-[var(--interactive-focus-ring)]')}
      >
        {icon}
        {name}
        <span className="min-w-0 flex-1 truncate typography-meta text-muted-foreground">{file.note}</span>
      </button>
      {reveal && (
        <Button
          variant="ghost"
          size="icon"
          className="h-6 w-6 shrink-0 rounded-md text-muted-foreground hover:text-foreground"
          title={label}
          aria-label={label}
          onClick={reveal}
        >
          <Icon name="folder-open" className="h-3.5 w-3.5" />
        </Button>
      )}
    </div>
  );
}

/**
 * The files a piece of work produced, listed at the end of the agent's report: each its type's icon, as the file tree
 * shows it, its name and the agent's sentence on it; opened in a Files tab, where geographic data shows as a map, or
 * shown in the system's file manager. By folder when they lie in several. A file that is not there says so, in red,
 * rather than the agent's sentence on a file the user cannot have.
 */
export function Files({ props: value }: { props: BlockValue }) {
  const image = React.useContext(MarkdownPresentationContext)?.purpose === 'image';
  return image ? <FilesPicture value={value} /> : <LiveFiles value={value} />;
}

/** The files by folder, each folder under its heading but for files the project's folder holds itself. */
function Listing({ groups, directory, home, row }: {
  groups: FileGroup[];
  directory: string | undefined;
  home: string;
  row: (file: ListedFile, indented: boolean, index: number) => React.ReactNode;
}) {
  const { locale } = useI18n();
  const text = uiBlockText(locale);
  let index = 0;
  return (
    <div className="oc-box flex flex-col border border-border">
      {groups.map((group) => (
        <div key={group.folder ?? ''} className="flex flex-col border-t border-border pt-1 first:border-t-0 first:pt-0">
          {group.folder !== null && (
            <div className="flex min-w-0 items-center gap-1.5 px-2 pt-1.5 pb-0.5 typography-meta text-muted-foreground">
              <Icon name="folder-3" className="size-3.5 shrink-0" />
              <span className="truncate">{folderLabel(group.folder, directory, home, text.projectFolder)}</span>
            </div>
          )}
          {group.files.map((file) => row(file, group.folder !== null, index++))}
        </div>
      ))}
    </div>
  );
}

/**
 * The block in a reply saved as an image, drawn offscreen with no chat around it: the files as the agent listed them,
 * by the folder the reply was given, without asking which are there or offering to open them.
 */
function FilesPicture({ value }: { value: BlockValue }) {
  const listed = useProps(props.Files, value);
  const directory = React.useContext(MarkdownPresentationContext)?.directory || undefined;
  const home = useDirectoryStore((state) => state.homeDirectory);
  const groups = groupFiles(listed?.files ?? [], directory, home);
  if (groups.length === 0) return null;
  return (
    <Listing groups={groups} directory={directory} home={home} row={(file, indented) => (
      <div key={file.path} className="flex rounded-md pe-1.5">
        <div className={rowLead(indented)}>
          {fileIcon(file, false)}
          {fileName(file, false)}
          <span className="min-w-0 flex-1 truncate typography-meta text-muted-foreground">{file.note}</span>
        </div>
      </div>
    )} />
  );
}

function LiveFiles({ value }: { value: BlockValue }) {
  const listed = useProps(props.Files, value);
  const mode = useEntrance(`Files ${JSON.stringify(value)}`);
  const directory = useEffectiveDirectory();
  const home = useDirectoryStore((state) => state.homeDirectory);
  const groups = React.useMemo(() => groupFiles(listed?.files ?? [], directory, home), [directory, home, listed]);
  const missing = useMissing(groups.flatMap((group) => group.files.map((file) => file.path)), directory, mode !== 'hidden');
  if (groups.length === 0 || mode === 'hidden') return null;
  return (
    <Listing groups={groups} directory={directory} home={home} row={(file, indented, index) => (
      <FileRow key={file.path} file={file} missing={missing.has(file.path)} indented={indented} delay={60 * index} mode={mode} />
    )} />
  );
}
