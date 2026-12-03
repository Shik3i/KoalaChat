FROM emscripten/emsdk:4.0.15@sha256:27bc6267cb285223b8aebb7627bfebae7cb3ad2aaa0d5923b8aa5321793033e8 AS build
WORKDIR /build

RUN curl -fsSL https://codeload.github.com/DanBloomberg/leptonica/tar.gz/refs/tags/1.87.0 -o leptonica.tgz \
    && echo 'fa2b40c5caea96d1bb93a97486262aed8731b69ce25a84a6bf5d25323e33f631  leptonica.tgz' | sha256sum -c - \
    && tar -xzf leptonica.tgz \
    && emcmake cmake -S leptonica-1.87.0 -B lept-build -DCMAKE_BUILD_TYPE=Release \
      -DCMAKE_INSTALL_PREFIX=/ocr-libs -DBUILD_SHARED_LIBS=OFF -DBUILD_PROG=OFF \
      -DSW_BUILD=OFF -DLIBWEBP_SUPPORT=OFF -DOPENJPEG_SUPPORT=OFF \
    && cmake --build lept-build --target install --parallel 4

RUN curl -fsSL https://codeload.github.com/tesseract-ocr/tesseract/tar.gz/refs/tags/5.5.5 -o tesseract.tgz \
    && echo 'b02cf6f37cfc95be5bf7e4b2d39e51997b1ac41f7beb4e2bd16777bb67561c79  tesseract.tgz' | sha256sum -c - \
    && tar -xzf tesseract.tgz \
    && emcmake cmake -S tesseract-5.5.5 -B tess-build -DCMAKE_BUILD_TYPE=Release \
      -DCMAKE_PREFIX_PATH=/ocr-libs -DLeptonica_DIR=/ocr-libs/lib/cmake/leptonica \
      -DBUILD_SHARED_LIBS=OFF -DBUILD_TRAINING_TOOLS=OFF -DGRAPHICS_DISABLED=ON \
      -DDISABLED_LEGACY_ENGINE=ON -DDISABLE_CURL=ON -DDISABLE_TIFF=ON -DDISABLE_ARCHIVE=ON \
      -DENABLE_NATIVE=OFF \
      -DHAVE_AVX=OFF -DHAVE_AVX2=OFF -DHAVE_AVX512F=OFF -DHAVE_FMA=OFF -DHAVE_SSE4_1=OFF \
    && cmake --build tess-build --target libtesseract --parallel 4

COPY ocr.c .
RUN mkdir /out \
    && emcc ocr.c -I tesseract-5.5.5/include \
      tess-build/libtesseract.a /ocr-libs/lib/libleptonica.a \
      -O2 --no-entry -s MODULARIZE=1 -s EXPORT_ES6=1 -s ENVIRONMENT=worker \
      -s DYNAMIC_EXECUTION=0 -s ALLOW_MEMORY_GROWTH=1 -s MAXIMUM_MEMORY=268435456 \
      -s EXPORTED_FUNCTIONS=_malloc,_free,_koala_ocr,_TessDeleteText,_TessVersion \
      -s EXPORTED_RUNTIME_METHODS=UTF8ToString,HEAPU8 \
      -o /out/ocr.mjs \
    && cp tesseract-5.5.5/LICENSE /out/LICENSE.tesseract \
    && cp leptonica-1.87.0/leptonica-license.txt /out/LICENSE.leptonica

FROM scratch
COPY --from=build /out/ /
