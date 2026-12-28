# Arabic offline translator

Listens to spoken Arabic and shows it in English and Malayalam. It works offline after one download, and audio never leaves the device.

## Publish it on GitHub Pages

1. On GitHub, create a new **public** repository, for example `arabic-translator`.
2. Choose **uploading an existing file**, drag in **all** the files from this folder, and commit.
3. Open **Settings > Pages**. Under **Branch** choose `main` and `/ (root)`, then **Save**.
4. After a minute or two the app is at `https://YOUR-NAME.github.io/arabic-translator/`.

## Use it

1. Open the link in Chrome, Edge or Safari while online.
2. Press **Install app** first if you want an icon (on iPhone: Safari, Share, Add to Home Screen, then do the downloads inside the installed app). Choose **Small** (about 300 MB, the right one for phones) or **Better** (about 1.2 GB) and wait for the download.
3. From then on it works without internet. Clearing the browser's site data removes the download.

For a khutbah: load the app beforehand, set **Show** to one language, press **Start listening**, then **Mosque view**. Keep the screen on.

## The Qur'an tab

Download it once (about 110 MB). Then recite, or play a recitation nearby: the app finds the verse, follows word by word, and shows the published meaning. **Hide words to practise** keeps the text hidden until you recite it. It does not check tajweed.

When the Qur'an is downloaded, verses heard in a khutbah also show their published meaning.

## Recordings

**Record** saves sound in the browser, also while translating. Under **Recordings** you can play, translate, find verses, save or delete.

The translator also handles audio or video files and typed Arabic.

## Change it

After editing any file, change `VERSION` in `sw.js` (and the version shown in `index.html`), or people will keep seeing the old version.

## Models and licences

| Part | Small | Better |
| --- | --- | --- |
| Speech | Whisper base | Whisper small |
| Translation | OPUS-MT ar-en and en-mul (Apache 2.0) | NLLB-200 distilled 600M (CC BY-NC 4.0, **non-commercial only**) |

For business use, remove the Better option. Qur'an speech: Whisper base trained on recitation by Tarteel (Apache 2.0), browser version `iqbalaesthetic/Basira`. Qur'an Arabic and Saheeh International: QuranEnc.com through `quran-json` (CC BY 4.0). Malayalam (Abdul Hameed Madani and Kunhi Mohammed): QuranEnc.com through `fawazahmed0/quran-api`. Keep the text unchanged and keep the credit. Font: Amiri Quran (OFL).

The models download from Hugging Face and run with Transformers.js.
