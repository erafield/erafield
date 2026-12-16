"""Convert a pinned local Helsinki-NLP snapshot into a private erafield QA pack.

No network, publication or runtime registration. See README.md in this directory.
"""
import argparse
import hashlib
import json
import os
from pathlib import Path
import shutil
import tempfile

SOURCES = json.loads(Path(__file__).with_name("sources.json").read_text("utf-8"))
INPUTS = {"README.md", "config.json", "generation_config.json", "pytorch_model.bin",
          "source.spm", "target.spm", "tokenizer_config.json", "vocab.json"}
NETWORKS = ("encoder_model", "decoder_model_merged")
OUTPUTS = {"config.json", "generation_config.json", "tokenizer.json", "tokenizer_config.json",
           *(f"onnx/{name}_quantized.onnx" for name in NETWORKS)}


def digest(path, git=False):
    with path.open("rb") as stream:
        if not git:
            return hashlib.file_digest(stream, "sha256").hexdigest()
        h = hashlib.sha1(f"blob {path.stat().st_size}\0".encode("ascii"), usedforsecurity=False)
        for block in iter(lambda: stream.read(1024 * 1024), b""):
            h.update(block)
        return h.hexdigest()


def stage(source, destination, entry):
    if set(entry["files"]) != INPUTS:
        raise ValueError("Unexpected snapshot layout")
    destination.mkdir()
    for name in sorted(INPUTS):
        path = source / name
        if not path.is_file() or path.is_symlink():
            raise ValueError(f"Missing regular file {name}")
        # Restrict the exporter's inputs to this exact verified set.
        copy = destination / name
        shutil.copyfile(path, copy)
        git = name != "pytorch_model.bin"
        actual = ("git:" if git else "sha256:") + digest(copy, git)
        if actual != entry["files"][name]:
            raise ValueError(f"Digest mismatch for {name}")


def save(path, data):
    path.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def tokenizer(source, output, entry):
    import sentencepiece as spm
    from tokenizers import Tokenizer, decoders, models, normalizers, pre_tokenizers, processors

    vocab = json.loads((source / "vocab.json").read_text("utf-8"))
    if sorted(vocab.values()) != list(range(len(vocab))):
        raise ValueError("Marian token IDs are not contiguous")
    for language_token in entry["languages"].values():
        if language_token and language_token not in vocab:
            raise ValueError(f"Missing target token {language_token}")
    sp = spm.SentencePieceProcessor(model_file=str(source / "source.spm"))
    scores = {sp.id_to_piece(i): sp.get_score(i) for i in range(sp.get_piece_size())}
    # Marian uses one vocabulary for both sides. Target-only pieces must
    # keep their decoder IDs without competing with normal input pieces.
    pieces = [(word, scores.get(word, -100.0)) for word in sorted(vocab, key=vocab.get)]
    engine = Tokenizer(models.Unigram(pieces, unk_id=vocab["<unk>"]))
    engine.normalizer = normalizers.NFKC()
    engine.pre_tokenizer = pre_tokenizers.Sequence([
        pre_tokenizers.WhitespaceSplit(), pre_tokenizers.Metaspace(replacement="▁", prepend_scheme="always"),
    ])
    engine.decoder = decoders.Metaspace(replacement="▁", prepend_scheme="always")
    engine.post_processor = processors.TemplateProcessing(
        single="$A </s>", pair="$A $B </s>", special_tokens=[("</s>", vocab["</s>"])])
    engine.add_special_tokens(["</s>", "<unk>", "<pad>"])
    if engine.get_vocab() != vocab:
        raise ValueError("Tokenizer changed the source vocabulary")
    engine.save(str(output / "tokenizer.json"))
    save(output / "tokenizer_config.json", {
        "tokenizer_class": "MarianTokenizer", "model_max_length": 512, "source_lang": "en",
        "target_lang": entry["model"].split("-")[-1], "separate_vocabs": False,
        "pad_token": "<pad>", "unk_token": "<unk>", "eos_token": "</s>",
        "clean_up_tokenization_spaces": True, "sp_model_kwargs": {},
    })


def convert(source, work, output, entry):
    os.environ.update(HF_HUB_OFFLINE="1", TRANSFORMERS_OFFLINE="1", HF_HUB_DISABLE_TELEMETRY="1",
                      TORCH_FORCE_WEIGHTS_ONLY_LOAD="1")
    import onnx
    from onnxruntime.quantization import QuantType, quantize_dynamic
    from optimum.exporters.onnx import main_export

    exported = work / "export"
    main_export(str(source), output=exported, task="text2text-generation-with-past",
                framework="pt", device="cpu", local_files_only=True, trust_remote_code=False)
    (output / "onnx").mkdir(parents=True)
    for name in NETWORKS:
        target = output / "onnx" / f"{name}_quantized.onnx"
        quantize_dynamic(str(exported / f"{name}.onnx"), str(target), weight_type=QuantType.QInt8,
                         extra_options={"EnableSubgraph": True})
        onnx.checker.check_model(str(target))
    for name in ("config.json", "generation_config.json"):
        config = json.loads((source / name).read_text("utf-8"))
        config.pop("_name_or_path", None)
        save(output / name, config)
    tokenizer(source, output, entry)


def manifest(pack, entry):
    actual = {f.relative_to(pack).as_posix() for f in pack.rglob("*") if f.is_file()}
    if actual != OUTPUTS:
        raise ValueError("Incomplete or unexpected pack contents")
    files = {f: {"bytes": (pack / f).stat().st_size, "sha256": digest(pack / f)} for f in sorted(actual)}
    if any(not v["bytes"] for v in files.values()):
        raise ValueError("Empty file")
    return {"source": entry, "files": files, "bytes": sum(v["bytes"] for v in files.values()),
            "build": hashlib.sha256(json.dumps(files, sort_keys=True).encode()).hexdigest()}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("model", choices=SOURCES)
    parser.add_argument("snapshot", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    entry = SOURCES[args.model]
    if args.output.exists() or not args.output.parent.is_dir():
        parser.error("Choose an unused output path under an existing directory")
    with tempfile.TemporaryDirectory(dir=args.output.parent) as tmp:
        work = Path(tmp)
        stage(args.snapshot, work / "source", entry)
        candidate = work / "candidate"
        convert(work / "source", work, candidate / "model", entry)
        record = manifest(candidate / "model", entry)
        save(candidate / "manifest.json", record)
        shutil.copyfile(work / "source" / "README.md", candidate / "upstream-README.md")
        candidate.rename(args.output)
        print(args.model, record["build"], record["bytes"])


if __name__ == "__main__":
    main()
