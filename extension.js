import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as ModalDialog from 'resource:///org/gnome/shell/ui/modalDialog.js';
import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';

import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';
import {generateWorkspaceName} from './ai.js';
import {
    defaultWorkspaceName,
    displayWorkspaceNames,
    ensureWorkspaceNames,
    getWorkspaceSettings,
    isDefaultWorkspaceName,
    setWorkspaceName,
    workspaceCount,
} from './names.js';

const PANEL_ROLE = 'workspace-titles';

const WorkspaceTitlesIndicator = GObject.registerClass(
class WorkspaceTitlesIndicator extends PanelMenu.Button {
    _init(extension) {
        super._init(0.0, 'Workspace Titles');
        this._extension = extension;
        this._label = new St.Label({style_class: 'workspace-titles-label', y_align: Clutter.ActorAlign.CENTER});
        this.add_child(this._label);
        this.set_accessible_name('Workspace Titles');
        this.refresh();
    }

    refresh() {
        if (!this._label)
            return;
        this._label.text = this._extension.getActiveWorkspaceName();
        this.menu.removeAll();
        const names = this._extension.getWorkspaceNames();
        const activeIndex = this._extension.getActiveWorkspaceIndex();
        const heading = new PopupMenu.PopupMenuItem('Workspace Titles', {reactive: false});
        heading.actor.add_style_class_name('popup-inactive-menu-item');
        this.menu.addMenuItem(heading);
        names.forEach((name, index) => {
            const item = new PopupMenu.PopupMenuItem(`${index + 1}: ${name}`);
            if (index === activeIndex)
                item.actor.add_style_class_name('selected');
            item.connect('activate', () => this._extension.openRenameDialog(index));
            this.menu.addMenuItem(item);
        });
        this.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
        this.menu.addAction('Rename active workspace…', () => this._extension.openRenameDialog(activeIndex));
        this.menu.addAction('Generate with AI…', () => this._extension.generateForWorkspace(activeIndex, false));
        this.menu.addAction('Open Preferences…', () => this._extension.openPreferences());
    }
});

export default class WorkspaceTitlesExtension extends Extension {
    enable() {
        this._settings = this.getSettings();
        this._workspaceSettings = null;
        this._workspaceManager = global.workspace_manager;
        this._signalConnections = [];
        this._overviewSignalIds = [];
        this._overviewLabels = [];
        this._overviewLabelActors = [];
        this._inFlight = new Set();
        this._refreshSource = 0;
        this._destroyed = false;
        try {
            this._workspaceSettings = getWorkspaceSettings();
            this._syncWorkspaceNames();
            this._signalConnections.push([this._workspaceSettings, this._workspaceSettings.connect('changed::workspace-names', () => this._queueRefresh())]);
        } catch (_) {
            this._workspaceSettings = null;
        }
        if (this._workspaceManager) {
            for (const signal of ['notify::n-workspaces', 'workspace-added', 'workspace-removed', 'active-workspace-changed'])
                this._signalConnections.push([this._workspaceManager, this._workspaceManager.connect(signal, () => this._queueRefresh())]);
        }
        this._signalConnections.push([this._settings, this._settings.connect('changed::panel-position', () => this._movePanelIndicator())]);
        this._signalConnections.push([this._settings, this._settings.connect('changed::auto-name', () => this._queueRefresh())]);
        this._indicator = new WorkspaceTitlesIndicator(this);
        Main.panel.addToStatusArea(PANEL_ROLE, this._indicator, 0, this._panelPosition());
        this._connectOverview();
        this._refreshIndicator();
    }

    disable() {
        this._destroyed = true;
        if (this._refreshSource)
            GLib.source_remove(this._refreshSource);
        this._refreshSource = 0;
        for (const [object, id] of this._signalConnections) {
            try { GObject.signal_handler_disconnect(object, id); } catch (_) { }
        }
        for (const id of this._overviewSignalIds) {
            try { GObject.signal_handler_disconnect(Main.overview, id); } catch (_) { }
        }
        this._signalConnections = [];
        this._overviewSignalIds = [];
        this._removeOverviewLabels();
        this._inFlight.clear();
        this._indicator?.destroy();
        this._indicator = null;
        this._workspaceSettings = null;
        this._workspaceManager = null;
    }

    _panelPosition() {
        const position = this._settings.get_string('panel-position');
        return ['left', 'center', 'right'].includes(position) ? position : 'left';
    }

    _movePanelIndicator() {
        const indicator = this._indicator;
        const panel = Main.panel;
        const container = indicator?.container;
        if (!container || !panel)
            return;
        const target = {left: panel._leftBox, center: panel._centerBox, right: panel._rightBox}[this._panelPosition()];
        if (!target || container.get_parent() === target)
            return;
        container.get_parent()?.remove_child(container);
        target.add_child(container);
    }

    _syncWorkspaceNames() {
        if (!this._workspaceSettings || !this._workspaceManager)
            return [];
        return ensureWorkspaceNames(this._workspaceSettings, workspaceCount(this._workspaceManager));
    }

    getWorkspaceNames() {
        const count = workspaceCount(this._workspaceManager);
        return this._workspaceSettings
            ? displayWorkspaceNames(this._workspaceSettings, count)
            : Array.from({length: count}, (_, index) => defaultWorkspaceName(index));
    }

    getActiveWorkspaceIndex() {
        return this._workspaceManager?.get_active_workspace_index?.() ?? 0;
    }

    getActiveWorkspaceName() {
        return this.getWorkspaceNames()[this.getActiveWorkspaceIndex()] ?? defaultWorkspaceName(0);
    }

    _refreshIndicator() {
        this._indicator?.refresh();
    }

    _queueRefresh() {
        if (this._destroyed || this._refreshSource)
            return;
        this._refreshSource = GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
            this._refreshSource = 0;
            if (this._destroyed)
                return GLib.SOURCE_REMOVE;
            this._syncWorkspaceNames();
            this._refreshIndicator();
            if (Main.overview.visible)
                this._updateOverviewLabels();
            if (this._settings.get_boolean('auto-name'))
                this._maybeAutoName(this.getActiveWorkspaceIndex());
            return GLib.SOURCE_REMOVE;
        });
        GLib.Source.set_name_by_id(this._refreshSource, 'workspace-titles-refresh');
    }

    _workspaceWindows(index) {
        const workspace = this._workspaceManager?.get_workspace_by_index?.(index);
        if (!workspace?.list_windows)
            return [];
        return workspace.list_windows().map(window => ({
            wmClass: window.get_wm_class?.() ?? '',
            title: window.get_title?.() ?? '',
        })).filter(window => window.wmClass || window.title);
    }

    generateForWorkspace(index, automatic = false) {
        if (!this._workspaceSettings || this._inFlight.has(index))
            return;
        const count = workspaceCount(this._workspaceManager);
        const names = ensureWorkspaceNames(this._workspaceSettings, count);
        const originalName = names[index] ?? defaultWorkspaceName(index);
        if (automatic && !isDefaultWorkspaceName(originalName, index))
            return;
        this._inFlight.add(index);
        generateWorkspaceName(this._settings, {workspaceIndex: index, windows: this._workspaceWindows(index)}, (error, name) => {
            this._inFlight.delete(index);
            if (this._destroyed)
                return;
            if (error || !name) {
                this._notify('AI could not generate a workspace name. The existing name was kept.');
                return;
            }
            if (automatic && (this.getWorkspaceNames()[index] ?? defaultWorkspaceName(index)) !== originalName)
                return;
            setWorkspaceName(this._workspaceSettings, index, name, workspaceCount(this._workspaceManager));
            this._queueRefresh();
        });
    }

    _maybeAutoName(index) {
        if (!this._workspaceSettings)
            return;
        const name = this.getWorkspaceNames()[index] ?? defaultWorkspaceName(index);
        if (isDefaultWorkspaceName(name, index))
            this.generateForWorkspace(index, true);
    }

    _notify(message) {
        try { Main.notify('Workspace Titles', message); } catch (_) { }
    }


    openRenameDialog(index) {
        if (!this._workspaceSettings)
            return;
        const current = this.getWorkspaceNames()[index] ?? defaultWorkspaceName(index);
        const dialog = new ModalDialog.ModalDialog({styleClass: 'workspace-titles-dialog'});
        const content = new St.BoxLayout({vertical: true, style_class: 'workspace-titles-dialog'});
        content.add_child(new St.Label({text: `Name workspace ${index + 1}`}));
        const entry = new St.Entry({text: current, can_focus: true, hint_text: 'Workspace name'});
        content.add_child(entry);
        dialog.contentLayout.add_child(content);
        dialog.setButtons([
            {label: 'Cancel', action: () => dialog.close(), key: Clutter.KEY_Escape},
            {label: 'Save', action: () => {
                setWorkspaceName(this._workspaceSettings, index, entry.get_text(), workspaceCount(this._workspaceManager));
                dialog.close();
                this._queueRefresh();
            }, key: Clutter.KEY_Return},
        ]);
        dialog.open();
        entry.grab_key_focus();
        entry.set_cursor_position(-1);
    }

    _connectOverview() {
        if (!Main.overview?.connect)
            return;
        this._overviewSignalIds.push(Main.overview.connect('shown', () => this._queueOverviewUpdate()));
        this._overviewSignalIds.push(Main.overview.connect('hiding', () => this._removeOverviewLabels()));
        this._overviewSignalIds.push(Main.overview.connect('hidden', () => this._removeOverviewLabels()));
    }

    _queueOverviewUpdate() {
        GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
            if (!this._destroyed && Main.overview.visible)
                this._updateOverviewLabels();
            return GLib.SOURCE_REMOVE;
        });
    }

    _thumbnailActors() {
        const controls = Main.overview?._overview?.controls;
        const display = controls?._workspacesDisplay;
        const thumbnailBox = controls?._thumbnailsBox ?? display?._thumbnailsBox;
        const candidates = [thumbnailBox?._thumbnails, display?._thumbnails, controls?._thumbnails];
        for (const collection of candidates) {
            if (!Array.isArray(collection) || collection.length === 0)
                continue;
            const actors = collection.map(item => item?.actor ?? item).filter(actor => actor && typeof actor.add_child === 'function');
            if (actors.length > 0)
                return actors;
        }
        const views = display?._workspacesViews;
        if (Array.isArray(views)) {
            for (const view of views) {
                const collection = view?._thumbnails ?? view?._workspaces;
                if (!Array.isArray(collection) || collection.length === 0)
                    continue;
                const actors = collection.map(item => item?.actor ?? item).filter(actor => actor && typeof actor.add_child === 'function');
                if (actors.length > 0)
                    return actors;
            }
        }
        return [];
    }

    _removeOverviewLabels() {
        for (const label of this._overviewLabels)
            label.destroy();
        this._overviewLabels = [];
        this._overviewLabelActors = [];
    }

    _updateOverviewLabels() {
        const actors = this._thumbnailActors();
        if (actors.length === 0)
            return;
        if (actors.length !== this._overviewLabelActors.length || actors.some((actor, index) => actor !== this._overviewLabelActors[index]))
            this._removeOverviewLabels();
        const names = this.getWorkspaceNames();
        actors.forEach((actor, index) => {
            let label = this._overviewLabels[index];
            if (!label) {
                label = new St.Label({style_class: 'workspace-title-overlay'});
                label.set_reactive(false);
                label.set_can_focus(false);
                label.set_x_align(Clutter.ActorAlign.START);
                label.set_y_align(Clutter.ActorAlign.START);
                actor.add_child(label);
                this._overviewLabels[index] = label;
            }
            label.text = names[index] ?? defaultWorkspaceName(index);
        });
        this._overviewLabelActors = actors;
    }
});
