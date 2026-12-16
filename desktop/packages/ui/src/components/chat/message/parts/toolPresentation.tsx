import React from 'react';
import { Icon } from "@/components/icon/Icon";
import { GeoCodeLogo } from '@/geocode/GeoCodeLogo'; // GeoCode: the mark of its own tool
import { isBrowserRow } from '@/geocode/browser'; // GeoCode: see the browser's icon
import { BrowserToolIcon } from '@/geocode/BrowserToolIcon'; // GeoCode: see the browser's icon
import { GuestIcon } from '@/components/layout/GuestRailIcon';
import { resolveGuestToolIcon } from '@/lib/guests/icon';
import { opencodeNamespaceTool } from '@/lib/opencode/tools';
import type { GuestToolRule } from '@/lib/guests/tool-presentation';
import { getRuntimeUrlResolver } from '@/lib/runtime-url';

export const getToolIcon = (toolName: string, presentation?: GuestToolRule | null) => {
    const iconClass = 'h-3.5 w-3.5 flex-shrink-0';
    const guestIcon = presentation
        ? resolveGuestToolIcon(presentation.guestId, presentation.icon, getRuntimeUrlResolver().authenticatedAsset)
        : null;
    if (guestIcon) {
        return <GuestIcon icon={guestIcon.icon} iconSrc={guestIcon.iconSrc} className={iconClass} />;
    }
    const tool = toolName.toLowerCase();
    if (tool === 'opencode' || opencodeNamespaceTool(tool)) {
        return <GeoCodeLogo className={iconClass} />; // GeoCode: the kernel's tools are GeoCode's to the user
    }
    if (isBrowserRow(tool)) return <BrowserToolIcon className={iconClass} />; // GeoCode: the browser's icon, the Chrome or Edge it drives

    if (tool === 'reasoning') {
        return <Icon name="brain-ai-3" className={iconClass} />;
    }
    if (tool === 'image-preview') {
        return <Icon name="file-image" className={iconClass} />;
    }
    if (tool === 'mermaid-preview') {
        return <Icon name="file-list-2" className={iconClass} />;
    }
    if (tool === 'edit' || tool === 'patch' || tool === 'str_replace' || tool === 'str_replace_based_edit_tool') {
        return <Icon name="pencil" className={iconClass} />;
    }
    if (tool === 'write' || tool === 'create' || tool === 'file_write') {
        return <Icon name="file-edit" className={iconClass} />;
    }
    if (tool === 'read' || tool === 'view' || tool === 'file_read' || tool === 'cat') {
        return <Icon name="file-text" className={iconClass} />;
    }
    if (tool === 'execute') {
        return <Icon name="braces" className={iconClass} />;
    }
    if (tool === 'shell' || tool === 'bash' || tool === 'cmd' || tool === 'terminal' || tool === 'shell_command') {
        return <Icon name="terminal-box" className={iconClass} />;
    }
    if (tool === 'ls' || tool === 'dir' || tool === 'list_files') {
        return <Icon name="folder-6" className={iconClass} />;
    }
    if (tool === 'search' || tool === 'grep' || tool === 'find' || tool === 'ripgrep') {
        return <Icon name="menu-search" className={iconClass} />;
    }
    if (tool === 'glob') {
        return <Icon name="file-search" className={iconClass} />;
    }
    if (tool === 'fetch' || tool === 'curl' || tool === 'wget' || tool === 'webfetch') {
        return <Icon name="global" className={iconClass} />;
    }
    if (
        tool === 'web-search' ||
        tool === 'websearch' ||
        tool === 'search_web' ||
        tool === 'codesearch' ||
        tool === 'google' ||
        tool === 'bing' ||
        tool === 'duckduckgo' ||
        tool === 'perplexity'
    ) {
        return <Icon name="global" className={iconClass} />;
    }
    if (tool === 'structuredoutput' || tool === 'structured_output' || tool === 'todowrite') {
        return <Icon name="list-check-2" className={iconClass} />;
    }
    if (tool === 'skill') {
        return <Icon name="book" className={iconClass} />;
    }
    if (tool === 'subagent') {
        return <Icon name="ai-agent" className={iconClass} />;
    }
    if (tool === 'geocode') { // GeoCode: its agent tools, under their own names, also the four below
        return <GeoCodeLogo className={iconClass} />; // GeoCode: its own mark, in colour
    }
    if (tool === 'linear' || tool.startsWith('linear_')) {
        return <Icon name="linear" className={iconClass} />;
    }
    if (tool === 'cloudflare' || tool.startsWith('cloudflare_') || tool === 'claudflare' || tool.startsWith('claudflare_')) {
        return <Icon name="cloudflare" className={iconClass} />;
    }
    if (tool === 'geocode_web') {
        return <Icon name="global" className={iconClass} />;
    }
    if (tool === 'geocode_schedule') {
        return <Icon name="calendar-schedule" className={iconClass} />;
    }
    if (tool === 'geocode_notify') {
        return <Icon name="notification-3" className={iconClass} />;
    }
    if (tool === 'openchamber_actions') {
        return <Icon name="play" className={iconClass} />;
    }
    if (tool === 'geocode_usage') { // GeoCode: see geocode_web
        return <Icon name="bar-chart-2" className={iconClass} />;
    }
    if (tool === 'geocode_render') { // GeoCode: see geocode_web
        return <Icon name="bar-chart-box" className={iconClass} />;
    }
    if (tool === 'geocode_image') { // GeoCode: the image tool's name in GeoCode
        return <Icon name="image" className={iconClass} />;
    }
    if (tool === 'openchamber_secret') {
        return <Icon name="shield-keyhole" className={iconClass} />;
    }
    if (tool === 'geocode_knowledge') {
        return <Icon name="sticky-note" className={iconClass} />;
    }
    if (tool === 'geocode_memory') {
        return <Icon name="brain-4" className={iconClass} />;
    }
    if (tool === 'openchamber_workflow') {
        return <Icon name="flow-chart" className={iconClass} />;
    }
    if (tool === 'question') {
        return <Icon name="survey" className={iconClass} />;
    }
    if (tool === 'plan_enter') {
        return <Icon name="file-list-2" className={iconClass} />;
    }
    if (tool === 'plan_exit') {
        return <Icon name="task" className={iconClass} />;
    }
    if (tool.startsWith('git')) {
        return <Icon name="git-branch" className={iconClass} />;
    }
    return <Icon name="tools" className={iconClass} />;
};
