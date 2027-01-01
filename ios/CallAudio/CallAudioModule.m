//
//  CallAudioModule.m
//  HarmonyAIChat
//
//  ObjC bridge for the Swift `CallAudio` module (realtime-stage 2-1b).
//

#import <React/RCTBridgeModule.h>

@interface RCT_EXTERN_MODULE(CallAudio, NSObject)

RCT_EXTERN_METHOD(enterCallMode:(RCTPromiseResolveBlock)resolve
                  reject:(RCTPromiseRejectBlock)reject)

RCT_EXTERN_METHOD(leaveCallMode:(RCTPromiseResolveBlock)resolve
                  reject:(RCTPromiseRejectBlock)reject)

@end
