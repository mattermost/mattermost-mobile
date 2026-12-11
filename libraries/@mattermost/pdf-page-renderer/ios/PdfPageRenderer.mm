#import "PdfPageRenderer.h"
#import "PdfPageRendererSpec.h"
#import <React/RCTUtils.h>

#if __has_include("mattermost_pdf_page_renderer-Swift.h")
#import <mattermost_pdf_page_renderer-Swift.h>
#else
#import <mattermost_pdf_page_renderer/mattermost_pdf_page_renderer-Swift.h>
#endif

using namespace facebook::react;

@interface PdfPageRenderer () <NativePdfPageRendererSpec>
@end

@implementation PdfPageRenderer

RCT_EXPORT_MODULE(PdfPageRenderer)

// Pages render one at a time, off the JS thread.
static dispatch_queue_t renderQueue(void) {
    static dispatch_queue_t queue;
    static dispatch_once_t once;
    dispatch_once(&once, ^{
        queue = dispatch_queue_create("com.mattermost.pdfpagerenderer", DISPATCH_QUEUE_SERIAL);
    });
    return queue;
}

RCT_EXPORT_METHOD(renderFirstPage:(NSString *)path
                  width:(double)width
                  resolve:(RCTPromiseResolveBlock)resolve
                  reject:(RCTPromiseRejectBlock)reject) {
    CGFloat scale = RCTScreenScale();
    dispatch_async(renderQueue(), ^{
        NSError *error = nil;
        NSDictionary *result = [PdfPageRendererWrapper renderFirstPageWithPath:path width:width scale:scale error:&error];
        if (result) {
            resolve(result);
        } else {
            reject(error.userInfo[@"code"] ?: @"RENDER_FAILED", error.localizedDescription, error);
        }
    });
}

- (std::shared_ptr<TurboModule>)getTurboModule:(const ObjCTurboModule::InitParams &)params {
    return std::make_shared<NativePdfPageRendererSpecJSI>(params);
}

@end
