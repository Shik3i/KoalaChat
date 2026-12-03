#include <tesseract/capi.h>

char *koala_ocr(const char *model, int model_size, const unsigned char *rgba,
                int width, int height, int german) {
    if (!model || model_size < 1 || model_size > 20000000 || !rgba ||
        width < 1 || width > 4096 || height < 1 || height > 4096 ||
        width * height > 8000000) {
        return 0;
    }

    TessBaseAPI *api = TessBaseAPICreate();
    if (!api) {
        return 0;
    }
    const char *language = german ? "deu" : "eng";
    char *result = 0;
    if (TessBaseAPIInit5(api, model, model_size, language, OEM_LSTM_ONLY,
                         0, 0, 0, 0, 0, 0) == 0) {
        TessBaseAPISetImage(api, rgba, width, height, 4, width * 4);
        result = TessBaseAPIGetUTF8Text(api);
    }
    TessBaseAPIDelete(api);
    return result;
}
