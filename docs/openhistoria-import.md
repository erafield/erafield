# Bring your OpenHistoria settings to erafield

1. Open the copy of OpenHistoria you want to use, Main or Beta. Go to **Settings → Diagnostics → Save log file**. If you already have a game ZIP exported from that app, you can use it or its `settings.txt` instead.
2. In erafield, select **Import from OpenHistoria** on the first language screen or under **Main menu → Settings → General**.
3. Choose **Main** or **Beta**, then **Choose report or ZIP**. Pick a file from that version. The report does not reliably identify the version.
4. Review the current and incoming values. Clear any setting you want to keep. AI connections and keys are separate options.
5. Choose **Apply selected settings**, then **Done**. Cancelling before applying leaves the current settings alone.

The importer reads the settings block in a text report of up to 8 MiB, or only the top-level `settings.txt` in a ZIP of up to 128 MiB. The settings block is limited to 256 KiB. Files stay on the device. Source files, campaigns and scenarios are left alone. Keep diagnostics private because they can include game details.

## What carries over

- Bundled interface languages, supported AI chat languages and sound effects.
- Supported label fonts, detailed maps, globe, terrain, country labels, weather, idle rotation and event camera movement. Explicit camera switches take precedence over combined motion preferences.
- Model reasoning, generation limits, time skip segmentation, live events, stopping on player failures and background batching.
- Optionally, supported AI models in fallback order, structured output modes and unambiguous per-task choices. Existing entries stay first. Existing task assignments win. Connections use the prefix `OH Main /` or `OH Beta /` and repeated names are skipped. To edit an existing connection, use the AI settings.

Privacy, network access, telemetry, custom parameters, request budgets, coding agents and incompatible settings are excluded. The browser build also enforces its normal provider restrictions.

## API keys

OpenHistoria masks keys in its reports. **Include AI models** and **Include API keys** both start off. To supply keys, enable both and paste into the password fields. Leave any providers you want to configure later blank. No test request is made. Desktop uses erafield's ordinary local connection storage. Browser keys last only until the tab reloads.

For a custom provider, verify the host and enter the full base URL yourself. Only HTTPS or loopback HTTP is allowed. Confirm the destination before providing a key. Changing the address clears pending keys.

If you already maintain a private connections JSON file, **Choose key file** accepts a separate file up to 64 KiB with this structure. The values below are placeholders.

```json
{
  "connections": [
    { "name": "Work", "provider": "gemini", "apiKey": "EXAMPLE_ONLY" },
    { "name": "Local", "provider": "openai-compatible", "endpoint": "http://localhost:1234/v1", "apiKey": "EXAMPLE_ONLY" }
  ]
}
```

The array can also be named `ai_connections`. Supported provider IDs are `gemini`, `openai`, `anthropic`, `openai-compatible` and `anthropic-compatible`. The original connection name and provider must match exactly. For compatible providers, the endpoint must also match exactly. The report itself cannot supply a key. Never send a key file with a bug report.
