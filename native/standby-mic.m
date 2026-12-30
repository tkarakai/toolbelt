// ToolBelt's standby microphone (docs/architecture.md, "Standby microphone"): a small helper of the
// app, so listening for a call word needs no window. src/bun/standby-mic.ts starts it, src/shared/
// standby.ts decides when it listens. It decides nothing itself: it reports what it can see (one
// `facts` line whenever they change) and opens or closes the microphone it's told to.
//
// Out, one JSON object a line:
//   {"facts":{"lid":false,"battery":false,"locked":false,"permission":"allowed",
//             "users":["Zoom"],"inputs":[{"uid":"…","name":"…","transport":"bltn"}]}}
//   {"opened":"<uid>"}   {"failed":"<uid>","status":-50}   {"pcm":"<base64 of 60 ms of 16 kHz mono PCM16>"}
// In, one command a line: `open <uid>`, `close`. It ends when its input closes, so it never
// outlives ToolBelt.
//
// Why not from ToolBelt's own process: bun is signed with the hardened runtime and without the
// microphone entitlement, which macOS can refuse; this helper isn't, and a fault here stays here.
#import <AVFoundation/AVFoundation.h>
#import <AppKit/AppKit.h>
#import <AudioToolbox/AudioToolbox.h>
#import <CoreAudio/CoreAudio.h>
#import <IOKit/IOKitLib.h>
#import <IOKit/ps/IOPowerSources.h>
#import <IOKit/ps/IOPSKeys.h>
#import <dlfcn.h>

enum { RATE = 16000, CHUNK = RATE * 60 / 1000, BUFFERS = 5 };

static AudioQueueRef queue;
static dispatch_queue_t out;

static void say(NSDictionary *line) {
	NSData *data = [NSJSONSerialization dataWithJSONObject:line options:NSJSONWritingSortedKeys error:nil];
	dispatch_async(out, ^{
		fwrite(data.bytes, 1, data.length, stdout);
		fputc('\n', stdout);
		if (fflush(stdout) != 0) exit(0);
	});
}

// ── the microphone ───────────────────────────────────────────────────────
static void heard(void *ctx, AudioQueueRef q, AudioQueueBufferRef b, const AudioTimeStamp *t, UInt32 n, const AudioStreamPacketDescription *d) {
	if (b->mAudioDataByteSize) say(@{@"pcm": [[NSData dataWithBytes:b->mAudioData length:b->mAudioDataByteSize] base64EncodedStringWithOptions:0]});
	AudioQueueEnqueueBuffer(q, b, 0, NULL); // fails, harmlessly, once the queue is stopping
}

static void closeMic(void) {
	if (!queue) return;
	AudioQueueDispose(queue, true);
	queue = NULL;
}

static OSStatus startMic(NSString *uid) {
	AudioStreamBasicDescription f = {
		.mSampleRate = RATE, .mFormatID = kAudioFormatLinearPCM,
		.mFormatFlags = kLinearPCMFormatFlagIsSignedInteger | kLinearPCMFormatFlagIsPacked,
		.mBytesPerPacket = 2, .mFramesPerPacket = 1, .mBytesPerFrame = 2, .mChannelsPerFrame = 1, .mBitsPerChannel = 16,
	};
	OSStatus s = AudioQueueNewInput(&f, heard, NULL, NULL, NULL, 0, &queue);
	if (s) return s;
	CFStringRef device = (__bridge CFStringRef)uid;
	if ((s = AudioQueueSetProperty(queue, kAudioQueueProperty_CurrentDevice, &device, sizeof device))) return s;
	for (int i = 0; i < BUFFERS; i++) {
		AudioQueueBufferRef b;
		if ((s = AudioQueueAllocateBuffer(queue, CHUNK * 2, &b))) return s;
		if ((s = AudioQueueEnqueueBuffer(queue, b, 0, NULL))) return s;
	}
	return AudioQueueStart(queue, NULL);
}

static void openMic(NSString *uid) {
	closeMic();
	OSStatus s = startMic(uid);
	if (!s) return say(@{@"opened": uid});
	closeMic();
	say(@{@"failed": uid, @"status": @(s)});
}

// ── what it can see ──────────────────────────────────────────────────────
static NSData *property(AudioObjectID o, AudioObjectPropertySelector sel, AudioObjectPropertyScope scope) {
	AudioObjectPropertyAddress a = {sel, scope, kAudioObjectPropertyElementMain};
	UInt32 n = 0;
	if (AudioObjectGetPropertyDataSize(o, &a, 0, NULL, &n) || !n) return nil;
	NSMutableData *d = [NSMutableData dataWithLength:n];
	if (AudioObjectGetPropertyData(o, &a, 0, NULL, &n, d.mutableBytes)) return nil;
	d.length = n;
	return d;
}
static UInt32 number(NSData *d) { return d.length >= 4 ? *(const UInt32 *)d.bytes : 0; }
static NSString *string(NSData *d) { return d.length == sizeof(void *) ? (NSString *)CFBridgingRelease(*(CFStringRef *)d.bytes) : nil; }

static NSArray *inputs(void) {
	NSMutableArray *found = [NSMutableArray array];
	NSData *ids = property(kAudioObjectSystemObject, kAudioHardwarePropertyDevices, kAudioObjectPropertyScopeGlobal);
	for (NSUInteger i = 0; i < ids.length / sizeof(AudioObjectID); i++) {
		AudioObjectID d = ((const AudioObjectID *)ids.bytes)[i];
		if (!property(d, kAudioDevicePropertyStreams, kAudioObjectPropertyScopeInput)) continue;
		NSString *uid = string(property(d, kAudioDevicePropertyDeviceUID, kAudioObjectPropertyScopeGlobal));
		if (!uid) continue;
		UInt32 t = CFSwapInt32HostToBig(number(property(d, kAudioDevicePropertyTransportType, kAudioObjectPropertyScopeGlobal)));
		[found addObject:@{
			@"uid": uid,
			@"name": string(property(d, kAudioObjectPropertyName, kAudioObjectPropertyScopeGlobal)) ?: @"Microphone",
			@"transport": [[NSString alloc] initWithBytes:&t length:4 encoding:NSISOLatin1StringEncoding] ?: @"",
		}];
	}
	return found;
}

/** The app a process works for (its own pid if unknown): ToolBelt for this helper and for WebKit's audio process, whose
 *  microphone use in a conversation isn't another app's. An undocumented call, so looked up and not needed. */
static pid_t appOf(pid_t pid) {
	static pid_t (*responsible)(pid_t);
	static dispatch_once_t once;
	dispatch_once(&once, ^{ responsible = (pid_t (*)(pid_t))dlsym(RTLD_DEFAULT, "responsibility_get_pid_responsible_for_pid"); });
	pid_t app = responsible ? responsible(pid) : pid;
	return app > 0 ? app : pid;
}

/** The other apps with a microphone open now (macOS 14.2 and later; none before). */
static NSArray *users(void) {
	NSMutableOrderedSet *names = [NSMutableOrderedSet orderedSet];
	if (@available(macOS 14.2, *)) {
		NSData *ids = property(kAudioObjectSystemObject, kAudioHardwarePropertyProcessObjectList, kAudioObjectPropertyScopeGlobal);
		for (NSUInteger i = 0; i < ids.length / sizeof(AudioObjectID); i++) {
			AudioObjectID p = ((const AudioObjectID *)ids.bytes)[i];
			if (!number(property(p, kAudioProcessPropertyIsRunningInput, kAudioObjectPropertyScopeGlobal))) continue;
			pid_t pid = (pid_t)number(property(p, kAudioProcessPropertyPID, kAudioObjectPropertyScopeGlobal));
			NSString *bundle = string(property(p, kAudioProcessPropertyBundleID, kAudioObjectPropertyScopeGlobal)) ?: @"";
			// "Hey Siri" listens all the time too.
			if (appOf(pid) == appOf(getpid()) || [bundle isEqualToString:@"com.apple.CoreSpeech"]) continue;
			[names addObject:[NSRunningApplication runningApplicationWithProcessIdentifier:pid].localizedName ?: (bundle.length ? bundle : @"another app")];
		}
	}
	return names.array;
}

static BOOL lidClosed(void) {
	io_service_t root = IOServiceGetMatchingService(kIOMainPortDefault, IOServiceMatching("IOPMrootDomain"));
	if (!root) return NO;
	id closed = CFBridgingRelease(IORegistryEntryCreateCFProperty(root, CFSTR("AppleClamshellState"), NULL, 0));
	IOObjectRelease(root);
	return [closed isKindOfClass:NSNumber.class] && [closed boolValue];
}

static BOOL onBattery(void) {
	CFTypeRef info = IOPSCopyPowerSourcesInfo();
	if (!info) return NO;
	BOOL battery = [(__bridge NSString *)IOPSGetProvidingPowerSourceType(info) isEqualToString:@kIOPMBatteryPowerKey];
	CFRelease(info);
	return battery;
}

/** The screen is locked, or another person's session is in front. */
static BOOL locked(void) {
	NSDictionary *s = CFBridgingRelease(CGSessionCopyCurrentDictionary());
	return !s || [s[@"CGSSessionScreenIsLocked"] boolValue] || ![s[(__bridge NSString *)kCGSessionOnConsoleKey] boolValue];
}

static NSString *permission(void) {
	switch ([AVCaptureDevice authorizationStatusForMediaType:AVMediaTypeAudio]) {
		case AVAuthorizationStatusAuthorized: return @"allowed";
		case AVAuthorizationStatusNotDetermined: return @"unasked";
		default: return @"denied";
	}
}

static void look(void) {
	static NSDictionary *last;
	@autoreleasepool {
		NSDictionary *facts = @{@"lid": @(lidClosed()), @"battery": @(onBattery()), @"locked": @(locked()), @"permission": permission(), @"users": users(), @"inputs": inputs()};
		if ([facts isEqual:last]) return;
		last = facts;
		say(@{@"facts": facts});
	}
}

static void command(NSString *line) {
	if ([line isEqualToString:@"close"]) return closeMic();
	if (![line hasPrefix:@"open "]) return;
	NSString *uid = [line substringFromIndex:5];
	if (![permission() isEqualToString:@"unasked"]) return openMic(uid);
	// The first time, macOS asks the person; the answer arrives as a changed `permission`.
	[AVCaptureDevice requestAccessForMediaType:AVMediaTypeAudio completionHandler:^(BOOL ok) {
		dispatch_async(dispatch_get_main_queue(), ^{ look(); });
	}];
}

int main(int argc, const char **argv) {
	@autoreleasepool {
		out = dispatch_queue_create("out", DISPATCH_QUEUE_SERIAL);
		look();
		// `facts`: say what it sees once, and never open anything (tests, packaging checks).
		if (argc > 1 && !strcmp(argv[1], "facts")) {
			dispatch_sync(out, ^{});
			return 0;
		}
		dispatch_source_t tick = dispatch_source_create(DISPATCH_SOURCE_TYPE_TIMER, 0, 0, dispatch_get_main_queue());
		dispatch_source_set_timer(tick, DISPATCH_TIME_NOW, NSEC_PER_SEC, NSEC_PER_SEC / 5);
		dispatch_source_set_event_handler(tick, ^{ look(); });
		dispatch_resume(tick);
		[NSThread detachNewThreadWithBlock:^{
			char *text = NULL;
			size_t cap = 0;
			ssize_t n;
			while ((n = getline(&text, &cap, stdin)) > 0) {
				NSString *line = [[[NSString alloc] initWithBytes:text length:(NSUInteger)n encoding:NSUTF8StringEncoding] stringByTrimmingCharactersInSet:NSCharacterSet.newlineCharacterSet];
				if (line) dispatch_async(dispatch_get_main_queue(), ^{ command(line); });
			}
			exit(0);
		}];
		CFRunLoopRun();
	}
	return 0;
}
