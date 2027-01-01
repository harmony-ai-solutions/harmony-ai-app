//
//  CallAudioModule.m
//  HarmonyAIChat
//
//  ObjC bridge for the Swift `CallAudio` module (realtime-stage 2-1b/2-6).
//

#import <React/RCTBridgeModule.h>
#import <React/RCTEventEmitter.h>

@interface RCT_EXTERN_MODULE(CallAudio, RCTEventEmitter)

RCT_EXTERN_METHOD(enterCallMode:(RCTPromiseResolveBlock)resolve
                  reject:(RCTPromiseRejectBlock)reject)

RCT_EXTERN_METHOD(leaveCallMode:(RCTPromiseResolveBlock)resolve
                  reject:(RCTPromiseRejectBlock)reject)

@end
