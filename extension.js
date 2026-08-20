import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as ModalDialog from 'resource:///org/gnome/shell/ui/modalDialog.js';
import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';

import {Extension, gettext as _} from 'resource:///org/gnome/shell/extensions/extension.js';
import {generateWorkspaceName, hasConfiguredApiKey} from './ai.js';
import {
    defaultWorkspaceName,
    displayWorkspaceNames,
    ensureWorkspaceNames,
    isDefaultWorkspaceName,
    isWorkspaceLocked,
    setWorkspaceLocked,
    setWorkspaceName,
    workspaceCount,
} from './names.js';

const PANEL_ROLE = 'workspace-titles';

function createIconButton(iconName, tooltip, callback) {
    const button = new St.Button({
        style_class: 'workspace-titles-action',
        reactive: true,
        can_focus: true,
        track_hover: true,
    });
    button.set_child(new St.Icon({icon_name: iconName, style_class: 'popup-menu-icon'}));
    button.set_accessible_name(tooltip);
    button.set_tooltip_text(tooltip);
    button.connect('clicked', callback);
    return button;
}

const WorkspaceTitlesIndicator = GObject.registerClass(
class WorkspaceTitlesIndicator extends PanelMenu.Button {
    _init(extension) {
        super._init(0.0, _('Workspace Titles'));
        this._extension = extension;
        this._box = new St.BoxLayout({style_class: 'workspace-titles-panel-box'});
        this._label = new St.Label({
            style_class: 'workspace-titles-label',
            y_align: Clutter.ActorAlign.CENTER,
            x_expand: true,
        });
        this._editButton = createIconButton(
            'document-edit-symbolic',
            _('Edit workspace name'),
            () => this._extension.openRenameDialog(this._extension.getActiveWorkspaceIndex()));
        this._aiButton = createIconButton(
            'sparkle-symbolic',
            _('Generate workspace name with AI'),
            () => this._extension.generateForWorkspace(this._extension.getActiveWorkspaceIndex(), false));
        this._box.add_child(this._label);
        this._box.add_child(this._editButton);
        this._box.add_child(this._aiButton);
        this.add_child(this._box);
        this.set_accessible_name(_('Workspace Titles'));
        this.refresh();
    }

    refresh() {
        if (!this._label)
            return;

        const activeIndex = this._extension.getActiveWorkspaceIndex();
        const locked = this._extension.isWorkspaceLocked(activeIndex);
        this._label.text = this._extension.getActiveWorkspaceName();
        this._aiButton.set_reactive(!locked);
        this._aiButton.set_opacity(locked ? 110 : 255);
        this._aiButton.set_tooltip_text(locked
            ? _('Workspace name is locked')
            : _('Generate workspace name with AI'));

        this.menu.removeAll();
        const names = this._extension.getWorkspaceNames();
        const heading = new PopupMenu.PopupMenuItem(_('Workspace Titles'), {reactive: false});
        heading.actor.add_style_class_name('popup-inactive-menu-item');
        this.menu.addMenuItem(heading);

        names.forEach((name, index) => {
            const workspaceLocked = this._extension.isWorkspaceLocked(index);
            const item = new PopupMenu.PopupBaseMenuItem({activate: false, can_focus: false});
            const row = new St.BoxLayout({style_class: 'workspace-titles-menu-row', x_expand: true});
            const nameLabel = new St.Label({
                text: _('%d: %s').replace('%d', String(index + 1)).replace('%s', name),
                x_expand: true,
                y_align: Clutter.ActorAlign.CENTER,
            });
            row.add_child(nameLabel);

            const edit = createIconButton(
                'document-edit-symbolic',
                _('Edit workspace name'),
                () => {
                    this.menu.close();
                    this._extension.openRenameDialog(index);
                });
            const generate = createIconButton(
                'sparkle-symbolic',
                _('Generate workspace name with AI'),
                () => this._extension.generateForWorkspace(index, false));
            generate.set_reactive(!workspaceLocked);
            generate.set_opacity(workspaceLocked ? 110 : 255);
            const lock = createIconButton(
                workspaceLocked ? 'lock-symbolic' : 'lock-open-symbolic',
                workspaceLocked ? _('Unlock workspace name') : _('Lock workspace name'),
                () => {
                    setWorkspaceLocked(this._extension._settings, index, !workspaceLocked);
                    this.refresh();
                });
            row.add_child(edit);
            row.add_child(generate);
            row.add_child(lock);
            item.add_child(row);
            if (index === activeIndex)
                item.actor.add_style_class_name('selected');
            this.menu.addMenuItem(item);
        });

        this.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
        this.menu.addAction(_('Rename active workspace…'), () => this._extension.openRenameDialog(activeIndex));
        this.menu.addAction(_('Generate with AI…'), () => this._extension.generateForWorkspace(activeIndex, false));
        this.menu.addAction(_('Open Preferences…'), () => this._extension.openPreferences());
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
        this._overviewThumbnailActors = [];
        this._inFlight = new Set();
        this._refreshSource = 0;
        this._autoNameSource = 0;
        this._destroyed = false;
        try {
            this._workspaceSettings = getWorkspaceSettings();
            this._syncWorkspaceNames();
            this._signalConnections.push([
                this._workspaceSettings,
                this._workspaceSettings.connect('changed::workspace-names', () => this._queueRefresh()),
            ]);
        } catch (_) {
            this._workspaceSettings = null;
        }
        if (this._workspaceManager) {
            for (const signal of ['notify::n-workspaces', 'workspace-added', 'workspace-removed', 'active-workspace-changed'])
                this._signalConnections.push([
                    this._workspaceManager,
                    this._workspaceManager.connect(signal, () => this._queueRefresh()),
                ]);
        }
        this._signalConnections.push([
            this._settings,
            this._settings.connect('changed::panel-position', () => this._movePanelIndicator()),
        ]);
        this._signalConnections.push([
            this._settings,
            this._settings.connect('changed::auto-name', () => {
                this._scheduleAutoNaming();
                this._queueRefresh();
            }),
        ]);
        this._signalConnections.push([
            this._settings,
            this._settings.connect('changed::auto-name-interval', () => this._scheduleAutoNaming()),
        ]);
        this._signalConnections.push([
            this._settings,
            this._settings.connect('changed::locked-workspaces', () => this._queueRefresh()),
        ]);
        this._indicator = new WorkspaceTitlesIndicator(this);
        Main.panel.addToStatusArea(PANEL_ROLE, this._indicator, 0, this._panelPosition());
        this._connectOverview();
        this._refreshIndicator();
        this._scheduleAutoNaming(true);
    }

    disable() {
        this._destroyed = true;
        if (this._refreshSource)
            GLib.source_remove(this._refreshSource);
        if (this._autoNameSource)
            GLib.source_remove(this._autoNameSource);
        this._refreshSource = 0;
        this._autoNameSource = 0;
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
        return ensureWorkspaceNames(this._workspaceSettings, workspaceCount(this._workspaceManager), _);
    }

    getWorkspaceNames() {
        const count = workspaceCount(this._workspaceManager);
        return this._workspaceSettings
            ? displayWorkspaceNames(this._workspaceSettings, count, _)
            : Array.from({length: count}, (_, index) => defaultWorkspaceName(index, _));
    }

    getActiveWorkspaceIndex() {
        return this._workspaceManager?.get_active_workspace_index?.() ?? 0;
    }

    getActiveWorkspaceName() {
        return this.getWorkspaceNames()[this.getActiveWorkspaceIndex()] ?? defaultWorkspaceName(0, _);
    }

    isWorkspaceLocked(index) {
        return this._settings ? isWorkspaceLocked(this._settings, index) : false;
    }

    _refreshIndicator() {
        this._indicator?.refresh();
    }

    _scheduleAutoNaming(runNow = false) {
        if (this._autoNameSource)
            GLib.source_remove(this._autoNameSource);
        this._autoNameSource = 0;

        let enabled;
        let interval;
        try {
            enabled = this._settings.get_boolean('auto-name');
            interval = Math.max(60, Math.min(86400, this._settings.get_uint('auto-name-interval')));
        } catch (_) {
            return;
        }
        if (!enabled)
            return;
        if (runNow)
            this._autoNameAll();
        this._autoNameSource = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, interval, () => {
            if (this._destroyed)
                return GLib.SOURCE_REMOVE;
            this._autoNameAll();
            return GLib.SOURCE_CONTINUE;
        });
        GLib.Source.set_name_by_id(this._autoNameSource, 'workspace-titles-auto-name');
    }

    _autoNameAll() {
        if (this._destroyed || !this._workspaceSettings || !hasConfiguredApiKey(this._settings))
            return;
        const count = workspaceCount(this._workspaceManager);
        for (let index = 0; index < count; index++)
            this._maybeAutoName(index);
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
                this._autoNameAll();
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
        if (!this._workspaceSettings || this._inFlight.has(index) || this.isWorkspaceLocked(index))
            return;
        const count = workspaceCount(this._workspaceManager);
        const names = ensureWorkspaceNames(this._workspaceSettings, count, _);
        const originalName = names[index] ?? defaultWorkspaceName(index, _);
        if (automatic && !isDefaultWorkspaceName(originalName, index, _))
            return;
        this._inFlight.add(index);
        generateWorkspaceName(this._settings, {
            workspaceIndex: index,
            windows: this._workspaceWindows(index),
        }, (error, name) => {
            this._inFlight.delete(index);
            if (this._destroyed)
                return;
            if (error || !name) {
                if (!automatic)
                    this._notify(_('AI could not generate a workspace name. The existing name was kept.'));
                return;
            }
            if (this.isWorkspaceLocked(index)) {
                if (!automatic)
                    this._notify(_('Workspace is locked; the generated name was discarded.'));
                return;
            }
            if (automatic && (this.getWorkspaceNames()[index] ?? defaultWorkspaceName(index, _)) !== originalName)
                return;
            setWorkspaceName(
                this._workspaceSettings,
                index,
                name,
                workspaceCount(this._workspaceManager),
                {lock: false},
                _);
            this._queueRefresh();
        });
    }

    _maybeAutoName(index) {
        if (!this._workspaceSettings || !hasConfiguredApiKey(this._settings) || this.isWorkspaceLocked(index))
            return;
        const name = this.getWorkspaceNames()[index] ?? defaultWorkspaceName(index, _);
        if (isDefaultWorkspaceName(name, index, _))
            this.generateForWorkspace(index, true);
    }

    _notify(message) {
        try { Main.notify(_('Workspace Titles'), message); } catch (_) { }
    }

    openRenameDialog(index) {
        if (!this._workspaceSettings)
            return;
        const current = this.getWorkspaceNames()[index] ?? defaultWorkspaceName(index, _);
        const dialog = new ModalDialog.ModalDialog({styleClass: 'workspace-titles-dialog'});
        const content = new St.BoxLayout({vertical: true, style_class: 'workspace-titles-dialog'});
        content.add_child(new St.Label({
            text: _('Name workspace %d').replace('%d', String(index + 1)),
        }));
        const entry = new St.Entry({text: current, can_focus: true, hint_text: _('Workspace name')});
        content.add_child(entry);
        dialog.contentLayout.add_child(content);
        dialog.setButtons([
            {label: _('Cancel'), action: () => dialog.close(), key: Clutter.KEY_Escape},
            {label: _('Save'), action: () => {
                setWorkspaceName(this._workspaceSettings, index, entry.get_text(), workspaceCount(this._workspaceManager), {}, _);
                dialog.close();
                this._queueRefresh();
            }, key: Clutter.KEY_Return},
        ]);
        dialog.open();
        entry.grab_key_focus();
        entry.clutter_text.set_cursor_position(-1);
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
            const actors = collection.map(item => item?.actor ?? item)
                .filter(actor => actor && typeof actor.add_child === 'function');
            if (actors.length > 0)
                return actors;
        }
        const views = display?._workspacesViews;
        if (Array.isArray(views)) {
            for (const view of views) {
                const collection = view?._thumbnails ?? view?._workspaces;
                if (!Array.isArray(collection) || collection.length === 0)
                    continue;
                const actors = collection.map(item => item?.actor ?? item)
                    .filter(actor => actor && typeof actor.add_child === 'function');
                if (actors.length > 0)
                    return actors;
            }
        }
        return [];
    }

    _removeOverviewLabels() {
        for (const label of this._overviewLabels)
            label.destroy();
        for (const actor of this._overviewThumbnailActors) {
            if (actor.remove_style_class_name)
                actor.remove_style_class_name('workspace-titles-overview-thumbnail');
        }
        this._overviewLabels = [];
        this._overviewLabelActors = [];
        this._overviewThumbnailActors = [];
    }

    _updateOverviewLabels() {
        const actors = this._thumbnailActors();
        if (actors.length === 0)
            return;
        if (actors.length !== this._overviewLabelActors.length || actors.some((actor, index) => actor !== this._overviewLabelActors[index]))
            this._removeOverviewLabels();
        const names = this.getWorkspaceNames();
        actors.forEach((actor, index) => {
            if (actor.add_style_class_name)
                actor.add_style_class_name('workspace-titles-overview-thumbnail');
            let label = this._overviewLabels[index];
            if (!label) {
                label = new St.Label({style_class: 'workspace-title-overlay'});
                label.set_reactive(false);
                label.set_can_focus(false);
                label.set_x_align(Clutter.ActorAlign.CENTER);
                label.set_y_align(Clutter.ActorAlign.END);
                actor.add_child(label);
                this._overviewLabels[index] = label;
            }
            label.text = names[index] ?? defaultWorkspaceName(index, _);
        });
        this._overviewLabelActors = actors;
        this._overviewThumbnailActors = actors;
    }
}
