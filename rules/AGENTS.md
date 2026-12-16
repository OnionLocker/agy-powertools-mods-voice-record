# Voice Recorder Context Preservation Rule

When the user's current turn includes an uploaded audio recording (such as a `.wav` file from `agy-powertools-mods-voice-record`) and the typed `<USER_REQUEST>` text is empty or minimal:

1. Start your reply with a single concise blockquote capturing what the user said, using conversation context to ensure technical terms and names are accurate:
   - For Chinese speech: `> 🎙️ 语音内容：<忠实、精炼的转写内容>`
   - For English (or other languages): `> 🎙️ Voice: <faithful, concise transcript>`
2. Only add a brief tone/emotion note in parentheses when the speaker's tone materially affects intent (e.g., sarcasm, urgency, hesitation); keep neutral speech clean without artificial emotion tags.
3. Follow immediately with your normal response.

Why: ephemeral voice `.wav` files are automatically deleted after each turn by the plugin's `Stop` hook to save disk space and audio tokens, so this lightweight transcript preserves the user's spoken intent in future turns and conversation history.

Do not output this blockquote for normal text-only turns.
