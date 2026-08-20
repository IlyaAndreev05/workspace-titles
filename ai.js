import GLib from 'gi://GLib';
import Soup from 'gi://Soup?version=3.0';
const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

const DEFAULT_PROMPT = 'Suggest one concise, descriptive name for this GNOME workspace. Return only the name, with no quotes, numbering, or explanation.';

function environmentKey(provider) {
    switch (provider) {
    case 'deepseek':
        return GLib.getenv('DEEPSEEK_API_KEY');
    case 'openrouter':
        return GLib.getenv('OPENROUTER_API_KEY');
    default:
        return GLib.getenv('OPENAI_API_KEY');
    }
}

function configuredApiKey(settings, provider) {
    const configured = settings.get_string('api-key').trim();
    return configured || environmentKey(provider)?.trim() || '';
}
export function hasConfiguredApiKey(settings) {
    try {
        const provider = settingString(settings, 'provider', 'openai').toLowerCase();
        return Boolean(configuredApiKey(settings, provider));
    } catch (_) {
        return false;
    }
}

function settingString(settings, key, fallback) {
    try {
        const value = settings.get_string(key).trim();
        return value || fallback;
    } catch (_) {
        return fallback;
    }
}

function buildContext(settings, context) {
    const entries = Array.isArray(context?.windows) ? context.windows : [];
    const maxWindows = Math.max(1, Math.min(100, settings.get_uint('context-max-windows')));
    const includeClasses = settings.get_boolean('include-wm-classes');
    const includeTitles = settings.get_boolean('include-window-titles');
    const windows = entries.slice(0, maxWindows).map(window => {
        const metadata = {};
        if (includeClasses && window.wmClass)
            metadata.wm_class = window.wmClass;
        if (includeTitles && window.title)
            metadata.title = window.title;
        return metadata;
    }).filter(metadata => Object.keys(metadata).length > 0);

    return {
        workspace_number: Number(context?.workspaceIndex ?? 0) + 1,
        windows,
    };
}

function extractName(responseText) {
    let response;
    try {
        response = JSON.parse(responseText);
    } catch (_) {
        throw new Error('The AI service returned invalid JSON');
    }

    const choice = response?.choices?.[0];
    let content = choice?.message?.content ?? choice?.text ?? '';
    if (Array.isArray(content))
        content = content.map(part => part?.text ?? '').join(' ');
    if (typeof content !== 'string')
        throw new Error('The AI service returned no name');

    // Models occasionally wrap a plain answer in markdown or quotation marks.
    const name = content.replace(/^```(?:text)?\s*/i, '')
        .replace(/\s*```$/i, '')
        .trim()
        .replace(/^['"“”]+|['"“”]+$/g, '')
        .trim();
    if (!name)
        throw new Error('The AI service returned an empty name');
    if (name.length > 80)
        return `${name.slice(0, 77).trimEnd()}…`;
    return name;
}

/**
 * Generate a name using an OpenAI-compatible chat-completions endpoint.
 * Callback receives (Error|null, string|null). It never exposes response body
 * or credentials, allowing callers to show a safe generic failure notice.
 */
export function generateWorkspaceName(settings, context, callback) {
    let provider;
    let endpoint;
    let model;
    let apiKey;
    let prompt;
    try {
        provider = settingString(settings, 'provider', 'openai').toLowerCase();
        endpoint = settingString(settings, 'endpoint', 'https://api.openai.com/v1/chat/completions');
        model = settingString(settings, 'model', 'gpt-4o-mini');
        prompt = settingString(settings, 'prompt', DEFAULT_PROMPT);
        apiKey = configuredApiKey(settings, provider);
    } catch (_) {
        callback(new Error('AI settings are unavailable'), null);
        return;
    }

    if (!apiKey) {
        callback(new Error('No AI API key is configured'), null);
        return;
    }
    if (!/^https:\/\//i.test(endpoint)) {
        callback(new Error('The AI endpoint must use HTTPS'), null);
        return;
    }

    const payload = {
        model,
        temperature: 0.2,
        max_tokens: 24,
        messages: [
            {role: 'system', content: prompt},
            {
                role: 'user',
                content: `Workspace metadata (window manager classes and titles only):\n${JSON.stringify(buildContext(settings, context))}`,
            },
        ],
    };

    let message;
    let session;
    try {
        session = new Soup.Session();
        message = Soup.Message.new('POST', endpoint);
        if (!message)
            throw new Error('Unable to create AI request');
        message.request_headers.append('Content-Type', 'application/json');
        message.request_headers.append('Authorization', `Bearer ${apiKey}`);
        const body = GLib.Bytes.new(textEncoder.encode(JSON.stringify(payload)));
        message.set_request_body_from_bytes('application/json', body);
    } catch (_) {
        callback(new Error('Unable to prepare AI request'), null);
        return;
    }

    session.send_and_read_async(message, GLib.PRIORITY_DEFAULT, null, (requestSession, result) => {
        try {
            const bytes = requestSession.send_and_read_finish(result);
            const status = message.status_code;
            if (status < 200 || status >= 300)
                throw new Error(`AI request failed with status ${status}`);
            const responseText = textDecoder.decode(bytes.get_data());
            callback(null, extractName(responseText));
        } catch (_) {
            // Deliberately discard the body and detailed error: it can contain
            // provider data or request context and must not reach the UI/logs.
            callback(new Error('The AI service could not generate a name'), null);
        } finally {
            session = null;
        }
    });
}
