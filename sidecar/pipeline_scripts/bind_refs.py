"""Turn @tags in a prompt into canvas placeholders {{node:ID}} / {{res:ID}}.

Usage:
  bind_refs.py <prompt.txt> --map TAG=REF [--map TAG=REF]... --out FILE [--allow-unused] [--json]

Literal "{{" in the prompt is escaped to "\\{{" first. Each @tag token is replaced by {{REF}}.
A tag is "@" plus word characters (letters, digits, underscore, CJK); a single "." or "-" is allowed only
between word characters, and the tag ends at any other character. Tokens are matched whole, so "@图片1"
never touches "@图片10". The JSON result also carries "chars", the length of the bound text.

Exit codes: 0 ok, 1 unmapped tag or unused mapping, 2 usage or input error.
"""
import argparse
import os
import re
import sys
from collections import OrderedDict

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from _common import atomic_write_text, emit, fail  # noqa: E402

TAG_RE = re.compile(r"@\w+(?:[.-]\w+)*")
REF_RE = re.compile(r"^(node|res):\S+$")


def parse_maps(items):
    mapping = OrderedDict()
    for item in items:
        if "=" not in item:
            fail("--map expects TAG=REF, got %r" % item)
        tag, ref = item.split("=", 1)
        if not TAG_RE.fullmatch(tag):
            fail("bad tag %r (must start with @ and contain no delimiters)" % tag)
        if not REF_RE.match(ref):
            fail("bad REF %r (must match node:ID or res:ID)" % ref)
        if tag in mapping:
            fail("duplicate mapping for %s" % tag)
        mapping[tag] = ref
    return mapping


def bind(text, mapping):
    escaped = text.replace("{{", "\\{{")
    tags_in_text = TAG_RE.findall(escaped)
    unmapped = sorted(set(t for t in tags_in_text if t not in mapping))
    if unmapped:
        return None, unmapped, None, []
    counts = OrderedDict()
    refs = []
    for tag in tags_in_text:
        counts[tag] = counts.get(tag, 0) + 1
        if mapping[tag] not in refs:
            refs.append(mapping[tag])
    bound = TAG_RE.sub(lambda m: "{{%s}}" % mapping[m.group(0)], escaped)
    return bound, [], counts, refs


def main(argv=None):
    parser = argparse.ArgumentParser(description="Bind @tags in a prompt to canvas refs.")
    parser.add_argument("prompt")
    parser.add_argument("--map", dest="maps", action="append", required=True)
    parser.add_argument("--out", required=True)
    parser.add_argument("--allow-unused", action="store_true")
    parser.add_argument("--json", action="store_true")
    args = parser.parse_args(argv)

    if not os.path.isfile(args.prompt):
        fail("prompt not found: %s" % args.prompt)
    mapping = parse_maps(args.maps)
    with open(args.prompt, encoding="utf-8") as handle:
        text = handle.read()
    bound, unmapped, counts, refs = bind(text, mapping)
    if unmapped:
        sys.stderr.write("error: unmapped tags: %s\n" % ", ".join(unmapped))
        return 1
    used = set(counts)
    unused = [tag for tag in mapping if tag not in used]
    if unused and not args.allow_unused:
        sys.stderr.write("error: mapped but never used: %s\n" % ", ".join(unused))
        return 1
    atomic_write_text(args.out, bound)
    result = {"out": os.path.abspath(args.out), "refs": refs, "replaced": dict(counts), "chars": len(bound)}
    text_out = "%s: %d refs, %d replacements, %d chars" % (result["out"], len(refs), sum(counts.values()),
                                                           len(bound))
    emit(result, args.json, text_out)
    return 0


if __name__ == "__main__":
    sys.exit(main())
