#import <Foundation/Foundation.h>

// Plain Objective-C: the pod's Swift module includes this header, and Swift can't import the
// C++ spec header. PdfPageRenderer.mm declares the spec conformance.
@interface PdfPageRenderer : NSObject

@end
