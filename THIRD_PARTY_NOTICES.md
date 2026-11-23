# Third-party notices

Code adapted from other projects keeps its notice here, and bundled fonts keep their own licence files. Packages installed from npm carry
their licences in `node_modules`.

## Code

### SignuDoc

- **Source:** https://github.com/NYLLON-SOFTWARE/SignuDoc (read through the GitHub API, Task ES-2a, ruling EN991)
- **Adapted in:** `src/lib/signing/seal.ts` (the CAdES signature, the RFC 3161 time-stamp request and check, the self-signed certificate,
  reading a PKCS#12 bundle; from `src/lib/services/pdf-seal.ts`) and `src/lib/signing/fonts.ts` (loading, HarfBuzz subsetting and the
  font fallback runs; from `src/lib/services/pdf-fonts.ts`). Test scenarios ported from `src/lib/certificate-race.dbtest.ts` are ours.
- **Licence:** MIT

```
MIT License

Copyright (c) 2026 Nyllon Software

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

### node-signpdf (@signpdf/placeholder-pdf-lib)

- **Source:** https://github.com/vbuch/node-signpdf
- **Adapted in:** `src/lib/signing/seal.ts` (`sealPdf`: the signature placeholder, written for @pdfme/pdf-lib instead of pdf-lib). The
  @signpdf/signpdf and @signpdf/utils packages themselves are installed from npm.
- **Licence:** MIT

```
MIT License

Copyright (c) 2019 The Authors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## Fonts (SIL Open Font License 1.1)

| File in `src/assets/fonts` | Source | Licence file |
| --- | --- | --- |
| `NotoSans-Regular.ttf`, `NotoSans-Bold.ttf` | Noto Sans 2.015, unhinted, https://github.com/notofonts/latin-greek-cyrillic (the copy SignuDoc bundles, byte for byte) | `LICENSE-NotoSans-OFL.txt` |
| `NotoSansCJKjp-Regular.ttf` | Noto Sans CJK JP, https://github.com/notofonts/noto-cjk; a modified version made by SignuDoc (fixed at weight 400, the default glyph of each character only; the licence file says how) | `LICENSE-NotoSansCJK-OFL.txt` |
| `GreatVibes-Regular.ttf` | Great Vibes, https://github.com/googlefonts/great-vibes | `LICENSE-GreatVibes-OFL.txt` |

Used by `src/lib/signing/fonts.ts` for the signed copy and its certificate; each PDF embeds a subset of the characters it draws. The fonts
are not sold on their own and keep their names; the OFL allows bundling them with software.
