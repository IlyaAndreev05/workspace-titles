import Adw from 'gi://Adw?version=1';
import Gio from 'gi://Gio';
import Gtk from 'gi://Gtk?version=4.0';

import {ExtensionPreferences} from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';
import {generateWorkspaceName} from './ai.js';
import {defaultWorkspaceName, displayWorkspaceNames, getWorkspaceSettings, setWorkspaceName} from './names.js';

export default class WorkspaceTitlesPreferences extends ExtensionPreferences {
    fillPreferencesWindow(window) {
        this._window = window;
        this._settings = this.getSettings();
        try { this._workspaceSettings = getWorkspaceSettings(); } catch (_) { this._workspaceSettings = null; }
        window.set_default_size(720, 720);
        const page = new Adw.PreferencesPage({title: 'Workspace Titles', icon_name: 'view-grid-symbolic'});
        window.add(page);
        this._addGeneralGroup(page);
        this._addNamesGroup(page);
        this._addAiGroup(page);
    }

    _addGeneralGroup(page) {
        const group = new Adw.PreferencesGroup({title: 'General', description: 'Names use GNOME’s native workspace-names setting.'});
        page.add(group);
        const panelRow = new Adw.ComboRow({title: 'Panel position', subtitle: 'The indicator defaults to the left panel box.'});
        panelRow.set_model(Gtk.StringList.new(['Left panel box', 'Center panel box', 'Right panel box']));
        const values = ['left', 'center', 'right'];
        const sync = () => panelRow.set_selected(Math.max(0, values.indexOf(this._settings.get_string('panel-position'))));
        panelRow.connect('notify::selected', () => this._settings.set_string('panel-position', values[panelRow.get_selected()] ?? 'left'));
        this._settings.connect('changed::panel-position', sync);
        sync();
        group.add(panelRow);
        const autoRow = new Adw.SwitchRow({title: 'Automatically generate names', subtitle: 'Off by default; only default-named workspaces can be changed.'});
        this._settings.bind('auto-name', autoRow, 'active', Gio.SettingsBindFlags.DEFAULT);
        group.add(autoRow);
    }

    _addNamesGroup(page) {
        this._namesGroup = new Adw.PreferencesGroup({title: 'Workspace names', description: 'Blank names become Рабочий стол N. Custom names are preserved.'});
        page.add(this._namesGroup);
        this._nameRows = [];
        this._rebuildNameRows();
        const refresh = new Gtk.Button({label: 'Refresh workspace list'});
        refresh.add_css_class('suggested-action');
        refresh.connect('clicked', () => this._rebuildNameRows());
        this._namesGroup.add(refresh);
    }

    _workspaceNames() {
        if (!this._workspaceSettings)
            return [defaultWorkspaceName(0)];
        const stored = this._workspaceSettings.get_strv('workspace-names');
        if (stored.length === 0) {
            this._workspaceSettings.set_strv('workspace-names', [defaultWorkspaceName(0)]);
            return [defaultWorkspaceName(0)];
        }
        return displayWorkspaceNames(this._workspaceSettings, stored.length);
    }

    _rebuildNameRows() {
        if (!this._namesGroup)
            return;
        for (const row of this._nameRows)
            this._namesGroup.remove(row);
        this._nameRows = [];
        const names = this._workspaceNames();
        names.forEach((name, index) => {
            const row = new Adw.EntryRow({title: `Workspace ${index + 1}`, text: name, show_apply_button: false});
            row.set_tooltip_text('Saved in org.gnome.desktop.wm.preferences/workspace-names');
            row.connect('changed', () => {
                if (this._workspaceSettings)
                    setWorkspaceName(this._workspaceSettings, index, row.get_text(), names.length);
            });
            const generate = new Gtk.Button({icon_name: 'sparkle-symbolic', tooltip_text: 'Generate with AI'});
            generate.add_css_class('flat');
            generate.connect('clicked', () => this._generateForRow(index, row, names.length));
            row.add_suffix(generate);
            this._namesGroup.add(row);
            this._nameRows.push(row);
        });
    }

    _addAiGroup(page) {
        const group = new Adw.PreferencesGroup({title: 'AI naming', description: 'Only WM classes and visible window titles are sent. Screenshots and application contents are never collected.'});
        page.add(group);
        const provider = new Adw.ComboRow({title: 'Provider'});
        provider.set_model(Gtk.StringList.new(['OpenAI', 'DeepSeek', 'OpenRouter', 'Custom']));
        const providerValues = ['openai', 'deepseek', 'openrouter', 'custom'];
        const syncProvider = () => provider.set_selected(Math.max(0, providerValues.indexOf(this._settings.get_string('provider'))));
        provider.connect('notify::selected', () => this._settings.set_string('provider', providerValues[provider.get_selected()] ?? 'custom'));
        this._settings.connect('changed::provider', syncProvider);
        syncProvider();
        group.add(provider);
        const endpoint = new Adw.EntryRow({title: 'HTTPS endpoint'});
        this._settings.bind('endpoint', endpoint, 'text', Gio.SettingsBindFlags.DEFAULT);
        group.add(endpoint);
        const model = new Adw.EntryRow({title: 'Model'});
        this._settings.bind('model', model, 'text', Gio.SettingsBindFlags.DEFAULT);
        group.add(model);
        const key = new Adw.EntryRow({title: 'API key', subtitle: 'Stored locally; never shown in notifications or logs.'});
        key.set_visibility(false);
        this._settings.bind('api-key', key, 'text', Gio.SettingsBindFlags.DEFAULT);
        group.add(key);
        const prompt = new Adw.EntryRow({title: 'Naming prompt'});
        this._settings.bind('prompt', prompt, 'text', Gio.SettingsBindFlags.DEFAULT);
        group.add(prompt);
        const classes = new Adw.SwitchRow({title: 'Include WM classes', subtitle: 'Application metadata such as org.gnome.Terminal.'});
        this._settings.bind('include-wm-classes', classes, 'active', Gio.SettingsBindFlags.DEFAULT);
        group.add(classes);
        const titles = new Adw.SwitchRow({title: 'Include window titles', subtitle: 'Visible title text can contain sensitive information.'});
        this._settings.bind('include-window-titles', titles, 'active', Gio.SettingsBindFlags.DEFAULT);
        group.add(titles);
        this._aiStatus = new Adw.ActionRow({title: '', visible: false});
        group.add(this._aiStatus);
        group.add(new Adw.ActionRow({title: 'Environment key fallback', subtitle: 'Uses OPENAI_API_KEY, DEEPSEEK_API_KEY, or OPENROUTER_API_KEY when the setting is empty.'}));
    }

    _showAiStatus(message, error = false) {
        if (!this._aiStatus)
            return;
        this._aiStatus.title = message;
        this._aiStatus.visible = true;
        this._aiStatus.remove_css_class('error');
        if (error)
            this._aiStatus.add_css_class('error');
    }

    _generateForRow(index, row, count) {
        if (row._workspaceTitlesAiBusy)
            return;
        row._workspaceTitlesAiBusy = true;
        this._showAiStatus('Generating…');
        generateWorkspaceName(this._settings, {workspaceIndex: index, windows: []}, (error, name) => {
            row._workspaceTitlesAiBusy = false;
            if (error || !name) {
                this._showAiStatus('AI failed; the existing name was kept.', true);
                return;
            }
            if (this._workspaceSettings)
                setWorkspaceName(this._workspaceSettings, index, name, count);
            row.set_text(name);
            this._showAiStatus(`Generated: ${name}`);
        });
    }
}
