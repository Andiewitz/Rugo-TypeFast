# Coach instrument recordings

The app plays original arrangements using ten short recordings from two libraries by
Versilian Studios. Both releases dedicate the samples to the public domain under
[CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/).

- [VS Chamber Orchestra Community Edition](https://github.com/sgossner/VSCO-2-CE/tree/52ceb8232052f43e60090dbdccc6eff7d0252ac2) · [License](https://github.com/sgossner/VSCO-2-CE/blob/52ceb8232052f43e60090dbdccc6eff7d0252ac2/LICENSE)
- [Versilian Community Sample Library](https://github.com/sgossner/VCSL/tree/7f9e4b50cf48d03092cbcb8091c77bc67cd81409) · [License](https://github.com/sgossner/VCSL/blob/7f9e4b50cf48d03092cbcb8091c77bc67cd81409/LICENSE)

Sam Gossner and Simon Dalzell recorded the orchestra samples. Elan Hickler of Soundemote
edited the original recordings. The links below identify the exact revisions used.

## Instrument bank

`client/app/src/sound/coach-instruments.flac` contains ten half-second slots in order.
The app can schedule different pitches and rhythms from a single local asset. No
network access to either library is required during a build or a lesson.

| Offset (s) | Voice | Original recording | Start (ms) | Cut length (ms) | High-pass (Hz) |
| ---: | --- | --- | ---: | ---: | ---: |
| 0.0 | cello | [pizzT_D2_v2_RR1.wav](https://github.com/sgossner/VSCO-2-CE/blob/52ceb8232052f43e60090dbdccc6eff7d0252ac2/Strings/Cello%20Section/pizzT/pizzT_D2_v2_RR1.wav) | 3 | 490 | 65 |
| 0.5 | harp | [EWHarp_Normal_D4_v2_RR1.wav](https://github.com/sgossner/VCSL/blob/7f9e4b50cf48d03092cbcb8091c77bc67cd81409/Chordophones/Composite%20Chordophones/Folk%20Harp/EWHarp_Normal_D4_v2_RR1.wav) | 0 | 490 | 180 |
| 1.0 | marimba | [Marimba_hit_Outrigger_F3_med_01.wav](https://github.com/sgossner/VCSL/blob/7f9e4b50cf48d03092cbcb8091c77bc67cd81409/Idiophones/Struck%20Idiophones/Marimba/Marimba_hit_Outrigger_F3_med_01.wav) | 4 | 445 | 120 |
| 1.5 | bell | [glock_soft_C5_02.wav](https://github.com/sgossner/VCSL/blob/7f9e4b50cf48d03092cbcb8091c77bc67cd81409/Idiophones/Struck%20Idiophones/Glockenspiel/glock_soft_C5_02.wav) | 0 | 480 | 300 |
| 2.0 | ocarina | [StdOcarina_Sus_D4.wav](https://github.com/sgossner/VCSL/blob/7f9e4b50cf48d03092cbcb8091c77bc67cd81409/Aerophones/Edge-blown%20Aerophones/Ocarina%2C%20Typical/Sustains/Sus/StdOcarina_Sus_D4.wav) | 0 | 355 | 210 |
| 2.5 | mbira | [Mbira6_Normal_MainSpirit_D#4_k13_vl3_rr2.wav](https://github.com/sgossner/VCSL/blob/7f9e4b50cf48d03092cbcb8091c77bc67cd81409/Idiophones/Plucked%20Idiophones/Kalimba%2C%20Kenya/Mbira6_Normal_MainSpirit_D%234_k13_vl3_rr2.wav) | 0 | 315 | 205 |
| 3.0 | block | [wood_click2_mp.wav](https://github.com/sgossner/VCSL/blob/7f9e4b50cf48d03092cbcb8091c77bc67cd81409/Idiophones/Struck%20Idiophones/Woodblock/wood_click2_mp.wav) | 4 | 100 | 220 |
| 3.5 | shaker | [Mid_ShakerLowFaster_Up_rr1.wav](https://github.com/sgossner/VCSL/blob/7f9e4b50cf48d03092cbcb8091c77bc67cd81409/Idiophones/Struck%20Idiophones/Shaker%2C%20Small/Mid_ShakerLowFaster_Up_rr1.wav) | 5 | 114 | 1300 |
| 4.0 | cajon | [Cajon_hit1_mp_rr1.wav](https://github.com/sgossner/VCSL/blob/7f9e4b50cf48d03092cbcb8091c77bc67cd81409/Idiophones/Struck%20Idiophones/Cajon/Cajon_hit1_mp_rr1.wav) | 0 | 200 | 60 |
| 4.5 | flute | [AltRecorder_Stac_E4_rr1_Main.wav](https://github.com/sgossner/VCSL/blob/7f9e4b50cf48d03092cbcb8091c77bc67cd81409/Aerophones/Edge-blown%20Aerophones/Baroque%20Alto%20Recorder/Staccato/AltRecorder_Stac_E4_rr1_Main.wav) | 4 | 240 | 250 |

## Preparing the asset

Average the channels to mono, apply a second-order Butterworth high-pass filter and
resample to 24 kHz. Cut each sample at the indicated times, keeping its natural attack.
Fade the first 16 samples in linearly and fade the end with a half cosine over
80 ms or one third of the cut, whichever is shorter. Normalize each peak to 0.9
and pad with silence to 12,000 frames. Concatenate the slots, quantize to signed
16-bit PCM and encode as FLAC. Check that decoding produces exactly 120,000 frames.
The silent gaps prevent a transposed note from bleeding into the next instrument.
