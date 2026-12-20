# Agentic Systems multimodal project perception

Agent tasks can request direct inspection of media stored inside the configured project root. Media is read only when the agent calls the scoped `inspect_media` tool and the existing project file-read permission is enabled.

## Supported media

- Images: PNG, JPEG, WebP and GIF. Image bytes are sent to a vision-capable model.
- Audio: WAV, MP3, M4A, AAC, OGG and FLAC. Audio bytes are sent as native audio input to Google Gemini models.
- Video: MP4, MOV, MKV, WebM, AVI and M4V. FFmpeg samples up to 12 frames at five-second intervals, scales frames to a maximum width of 1280 pixels, and extracts up to 60 seconds of mono 16 kHz audio when present. Frame timestamps are included in the model prompt.

## Requirements and limits

- Media paths must be relative to the configured project root. Existing path traversal, blocked-directory, symlink and file-read permission checks still apply.
- A source media file is limited to 24 MB. Extracted audio is included only when it is no larger than 12 MB.
- FFmpeg must be installed and available on PATH for video inspection. If it is missing, video inspection returns an explicit error.
- Use a vision-capable model for image/video inspection. Native audio inspection currently requires a Google Gemini provider/model. Unsupported provider/modality combinations return an explicit error so the runtime can try its configured fallback model.
- Media is processed for the current task; this change does not create a persistent media index or store extracted media in the project.

## Requesting inspection

Include the relative media path in the task description and ask the agent to inspect it, for example:

```text
Inspect public/assets/reference.png. Describe the layout, palette, texture quality and visible defects before proposing code changes.
```

For video:

```text
Inspect recordings/gameplay.mp4. Compare the sampled frames in timestamp order and listen to the extracted audio where available. Report visual and audio issues separately.
```

For audio:

```text
Listen to audio/voiceover.wav. Summarise the speech, note intelligibility and background noise, and identify timing or quality problems.
```
