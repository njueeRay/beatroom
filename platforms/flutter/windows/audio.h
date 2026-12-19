#pragma once

// Each handle owns a WAV, a renderer and one WinMM queue. Only the Dart owner
// calls these functions. Times always refer to the original recording.
#define BR_AUDIO extern "C" __declspec(dllexport)
BR_AUDIO void* br_audio_create();
BR_AUDIO int br_audio_open(void* deck, const wchar_t* filename);
BR_AUDIO int br_audio_play(void* deck);
BR_AUDIO int br_audio_play_pair(void* mainDeck, void* overlay);
BR_AUDIO int br_audio_pause(void* deck);
BR_AUDIO int br_audio_seek(void* deck, double seconds);
BR_AUDIO int br_audio_gain(void* deck, double gain);
BR_AUDIO int br_audio_rate(void* deck, double rate);
BR_AUDIO int br_audio_loop(void* deck, double start, double end);  // -1, -1 to clear
BR_AUDIO int br_audio_lead_in(void* deck, double start, double end);
BR_AUDIO double br_audio_position(void* deck);
// Returns 0/1 or a negative, one-shot error code from the audio worker.
BR_AUDIO int br_audio_playing(void* deck);
BR_AUDIO void br_audio_dispose(void* deck);
