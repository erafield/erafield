# erafield translation pack preparation

This directory contains an offline conversion tool. A source pin is not a playable model. The game offers only models listed in `server/translationModelCatalog.js`.

## Inputs

Use a separate Python 3.12 environment with PyTorch, Transformers, Optimum ONNX, ONNX Runtime, ONNX, Tokenizers, SentencePiece and Sacremoses. Keep source snapshots, conversion dependencies and all outputs outside the repository. The exporter uses local files and disables Hub access. It does not publish or register the result.

For each suffix, obtain the eight files in `sources.json` from the exact recorded Helsinki-NLP revision on Hugging Face. Use the actual weight bytes, not a Git LFS pointer. The build copies only those files to a temporary directory, validates the weight SHA-256 and checks the Git blob IDs of the other files before invoking the exporter. Keep the upstream model card and review its license and attribution terms before distribution.

## Build and validate

Run from the root of the checkout. The example uses an existing local Baltic snapshot and an unused output path.

```powershell
python -B scripts/translation-models/test_build_pack.py
python -B scripts/translation-models/build_pack.py bat D:\models\source\bat D:\models\output\bat
```

The output contains the six files used by the translation worker under `model`, an upstream README and a manifest of source pins, target tokens, output digests and sizes. The build ID identifies the complete output by content. The Baltic model needs separate Latvian and Lithuanian tests using the same download. The North Germanic model needs the Swedish token.

Before enabling a pack, verify its tokenizer IDs, run the compiled worker on real sentences and names, confirm offline reuse and removal, and validate both target selection and performance. Select a reviewed erafield distribution location and pin the exact tested bytes in the catalogue and desktop route. Leave unavailable packs out of the picker. Never use a fallback repository, user-provided model location or unpinned revision.

## Model delivery

The download Worker at models.erafield.net uses the MODELS binding to a private Standard R2 bucket. It serves only GET and HEAD for the six pinned files and NOTICE.txt per version. The deployed module has the same allowlist inlined. The source here derives it directly from the desktop catalogue. Test with node --test scripts/translation-models/download-worker.test.mjs. Build as an ES module with the catalogue bundled for deployment. No credentials or upload code belong in the download Worker.

Keep existing revision paths available for installed clients. The desktop gateway pins SHA-256 and exact length for every file. Its legacy cache migration uses the old URLs solely as local keys. The model owner name in each path records provenance. An update needs a fresh immutable revision, reviewed notices alongside each model and in public/assets/translation-model-licenses.txt, and verified download, offline restart, interrupted transfer and removal tests. Changing this checkout does not deploy the Worker.
