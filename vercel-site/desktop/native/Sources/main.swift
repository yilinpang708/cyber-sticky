import Cocoa
import WebKit
import Speech
import AVFoundation
import ApplicationServices
import UniformTypeIdentifiers
import SQLite3
import Carbon.HIToolbox

struct Sticky: Codable {
    var id: String
    var createdAt: Double
    var x: Double
    var y: Double
    var color: String
    var tilt: JSONValue?
    var tasks: [[String: JSONValue]]
    var width: Double?
    var height: Double?
}

// JSON values preserve all existing task fields without rebuilding task logic.
enum JSONValue: Codable {
    case string(String), number(Double), bool(Bool), null
    init(from decoder: Decoder) throws {
        let c = try decoder.singleValueContainer()
        if c.decodeNil() { self = .null }
        else if let b = try? c.decode(Bool.self) { self = .bool(b) }
        else if let n = try? c.decode(Double.self) { self = .number(n) }
        else { self = .string(try c.decode(String.self)) }
    }
    func encode(to encoder: Encoder) throws {
        var c = encoder.singleValueContainer()
        switch self {
        case .string(let s): try c.encode(s)
        case .number(let n): try c.encode(n)
        case .bool(let b): try c.encode(b)
        case .null: try c.encodeNil()
        }
    }
}

final class NotePanel: NSPanel {
    override var canBecomeKey: Bool { true }
    override var canBecomeMain: Bool { false }
}

final class WebHost: NSObject, WKScriptMessageHandler, WKNavigationDelegate {
    weak var app: DesktopApp?
    let id: String?
    let web: WKWebView
    let window: NSWindow
    var ready = false
    init(app: DesktopApp, note: Sticky?) {
        self.app = app
        id = note?.id
        let config = WKWebViewConfiguration()
        if app.firstRun && note != nil {
            config.userContentController.addUserScript(WKUserScript(source:"window.showWelcome=true",injectionTime:.atDocumentStart,forMainFrameOnly:true))
            app.firstRun=false
        }
        config.websiteDataStore = app.testing ? .nonPersistent() : .default()
        let noteJSON = app.json(app.notes)
        let idJSON = note.map { app.json($0.id) } ?? "null"
        let seed = "window.desktopInitialNotes=\(noteJSON);window.desktopNoteId=\(idJSON);localStorage.setItem('cyber-sticky-notes-v2',JSON.stringify(window.desktopNoteId?window.desktopInitialNotes.filter(n=>n.id===window.desktopNoteId):window.desktopInitialNotes));"
        config.userContentController.addUserScript(WKUserScript(source:seed,injectionTime:.atDocumentStart,forMainFrameOnly:true))
        web = WKWebView(frame:.zero,configuration:config)
        web.setValue(false, forKey:"drawsBackground")
        if let note = note {
            window = NotePanel(contentRect:NSRect(x:note.x,y:note.y,width:note.width ?? 342,height:note.height ?? 430),styleMask:[.borderless,.nonactivatingPanel],backing:.buffered,defer:false)
            window.level = NSWindow.Level(rawValue: Int(CGWindowLevelForKey(.desktopIconWindow))+1)
            window.collectionBehavior = [.canJoinAllSpaces,.stationary,.ignoresCycle]
            window.isOpaque = false
            window.backgroundColor = .clear
            window.hasShadow = false
            window.hidesOnDeactivate = false
            (window as? NSPanel)?.becomesKeyOnlyIfNeeded = false
            window.minSize = NSSize(width:300,height:360)
        } else {
            window = NSWindow(contentRect:NSRect(x:0,y:0,width:1100,height:750),styleMask:[.titled,.closable,.resizable,.miniaturizable],backing:.buffered,defer:false)
            window.center()
        }
        super.init()
        window.title = "Cyber Sticky"
        window.isReleasedWhenClosed = false
        window.contentView = web
        web.navigationDelegate = self
        config.userContentController.add(self,name:"desktop")
        let url = Bundle.main.resourceURL!.appendingPathComponent("web/index.html")
        web.loadFileURL(url,allowingReadAccessTo:url.deletingLastPathComponent())
    }
    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard let body=message.body as? [String:Any], let action=body["action"] as? String, let app=app else { return }
        switch action {
        case "ready": ready=true;app.hostReady(self)
        case "save": app.receive(body,source:self)
        case "drag","resize":
            if let x=body["x"] as? Double,let y=body["y"] as? Double {
                app.startManipulation(self,resize:action=="resize",at:NSPoint(x:window.frame.minX+x,y:window.frame.maxY-y))
            }
        case "speechStart": app.startSpeech(self)
        case "speechStop": if app.speechHost === self { app.stopSpeech() }
        case "organize": app.organize(body,host:self)
        default: break
        }
    }
    func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        decisionHandler(navigationAction.request.url?.isFileURL == true ? .allow : .cancel)
    }
    func sync() { if ready { web.evaluateJavaScript("window.desktopSync(\(app?.json(app?.notes ?? []) ?? "[]"))",completionHandler:nil) } }
    func dispose() {
        web.configuration.userContentController.removeScriptMessageHandler(forName:"desktop")
        web.stopLoading()
        window.close()
    }
}

final class DesktopApp: NSObject, NSApplicationDelegate, NSMenuDelegate {
    var notes: [Sticky] = []
    var hosts: [String:WebHost] = [:]
    var board: WebHost?
    var status: NSStatusItem!
    var globalMonitor: Any?
    var localMonitor: Any?
    var pressTimer: Timer?
    var ringTimer: Timer?
    var ring: NSPanel?
    var motionTimer: Timer?
    var pressPoint: NSPoint?
    var hotKey: EventHotKeyRef?
    var hotKeyHandler: EventHandlerRef?
    var hotKeyDown = false
    var shortcutItem: NSMenuItem?
    var raised = Set<String>()
    var lastDesktopPoint: NSPoint?
    var appReady = false
    var firstRun = false
    var pendingCreates: [NSPoint] = []
    var manipulation: (host:WebHost,point:NSPoint,frame:NSRect,resize:Bool)?
    var hidden = false
    var longPressEnabled = true
    var deleteTimers: [String:Timer] = [:]
    var engine: AVAudioEngine?
    var speechRequest: SFSpeechAudioBufferRecognitionRequest?
    var speechTask: SFSpeechRecognitionTask?
    weak var speechHost: WebHost?
    var speechGeneration = 0
    var saveTimer: Timer?
    let maxNotes = 30
    let testing = CommandLine.arguments.contains("--self-test")
    var didTest = false
    var dataURL: URL { FileManager.default.urls(for:.applicationSupportDirectory,in:.userDomainMask)[0].appendingPathComponent("Cyber Sticky/desktop-notes.json") }

    func json<T:Encodable>(_ value:T) -> String { String(data:(try? JSONEncoder().encode(value)) ?? Data("null".utf8),encoding:.utf8)! }
    func applicationDidFinishLaunching(_ notification: Notification) {
        if !testing && NSRunningApplication.runningApplications(withBundleIdentifier:Bundle.main.bundleIdentifier!).count>1 { NSApp.terminate(nil);return }
        NSApp.setActivationPolicy(.accessory)
        if !testing {
            if FileManager.default.fileExists(atPath:dataURL.path) {
                guard let data=try? Data(contentsOf:dataURL), let restored=try? JSONDecoder().decode([Sticky].self,from:data),
                      restored.count <= maxNotes, Set(restored.map(\.id)).count == restored.count else {
                    let alert=NSAlert()
                    alert.messageText="暂时无法读取便利贴，原数据已保留"
                    alert.runModal()
                    NSApp.terminate(nil)
                    return
                }
                notes=restored
            } else {
                notes=migrateOldApp()
                firstRun=notes.isEmpty && pendingCreates.isEmpty
            }
        }
        buildMenu()
        for index in notes.indices { notes[index] = visible(notes[index]); openNote(notes[index]) }
        appReady=true
        for point in pendingCreates { create(at:point) };pendingCreates=[]
        if testing { create(at:NSScreen.main?.visibleFrame.center ?? NSPoint(x:500,y:500));return }
        globalMonitor=NSEvent.addGlobalMonitorForEvents(matching:[.leftMouseDown,.leftMouseUp,.leftMouseDragged,.rightMouseDown]) { [weak self] event in self?.observe(event) }
        localMonitor=NSEvent.addLocalMonitorForEvents(matching:[.leftMouseUp,.leftMouseDragged]) { [weak self] event in self?.observe(event); return event }
        registerShortcut()
        NotificationCenter.default.addObserver(self,selector:#selector(screensChanged),name:NSApplication.didChangeScreenParametersNotification,object:nil)
        NSWorkspace.shared.notificationCenter.addObserver(self,selector:#selector(frontChanged(_:)),name:NSWorkspace.didActivateApplicationNotification,object:nil)
        showNotes()
    }
    func applicationShouldHandleReopen(_ sender:NSApplication,hasVisibleWindows flag:Bool) -> Bool {
        if appReady && !testing { showNotes() }
        return false
    }
    func application(_ application:NSApplication,open urls:[URL]) {
        for url in urls {
            guard url.scheme=="cybersticky",url.host=="create",let components=URLComponents(url:url,resolvingAgainstBaseURL:false) else{continue}
            let items=components.queryItems ?? []
            guard let x=items.first(where:{$0.name=="x"})?.value.flatMap(Double.init),let y=items.first(where:{$0.name=="y"})?.value.flatMap(Double.init),x.isFinite,y.isFinite else{continue}
            let point=NSPoint(x:x,y:y)
            if appReady { create(at:point) } else { pendingCreates.append(point) }
        }
    }
    func migrateOldApp() -> [Sticky] {
        let root=FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent("Library/WebKit/com.pangyilin.cybersticky/WebsiteData/Default")
        guard let files=FileManager.default.enumerator(at:root,includingPropertiesForKeys:nil) else{return []}
        for case let file as URL in files where file.lastPathComponent=="localstorage.sqlite3" {
            var database:OpaquePointer?
            guard sqlite3_open_v2(file.path,&database,SQLITE_OPEN_READONLY,nil)==SQLITE_OK else{if let db=database{sqlite3_close(db)};continue}
            defer{sqlite3_close(database)}
            var statement:OpaquePointer?
            guard sqlite3_prepare_v2(database,"SELECT value FROM ItemTable WHERE key='cyber-sticky-notes-v2'",-1,&statement,nil)==SQLITE_OK else{continue}
            defer{sqlite3_finalize(statement)}
            if sqlite3_step(statement)==SQLITE_ROW,let bytes=sqlite3_column_blob(statement,0){
                let raw=Data(bytes:bytes,count:Int(sqlite3_column_bytes(statement,0)))
                if let text=String(data:raw,encoding:.utf16LittleEndian),let data=text.data(using:.utf8),let imported=try? JSONDecoder().decode([Sticky].self,from:data){
                    return Array(imported.prefix(maxNotes)).map{ item in var n=item;n.y=Double((NSScreen.main?.visibleFrame.maxY ?? 800))-n.y-(n.height ?? 430);return visible(n)}
                }
            }
        }
        return []
    }
    func hostReady(_ host:WebHost) {
        guard testing,host.id != nil,!didTest else{return}
        didTest=true
        let script="""
        (()=>{
          const n=notes[0];
          const initial=document.querySelectorAll('.note').length===1;
          n.tasks=[{id:'test-1',text:'修改简历',done:false,date:today()}];
          n.color='pink';save();
          const color=document.querySelector('.note').dataset.color;
          const task=document.querySelector('.task input').value;
          const nativeVoice=window.SpeechRecognition.name==='NativeRecognition';
          return {initial,color,task,nativeVoice,peel:!!window.Peel,transparent:getComputedStyle(document.body).backgroundColor,header:getComputedStyle(document.querySelector('.topbar')).display,noteWidth:document.querySelector('.note').getBoundingClientRect().width};
        })()
        """
        host.web.evaluateJavaScript(script) { value,error in
            print("DESKTOP_CHECK",value ?? "nil",error?.localizedDescription ?? "OK")
            host.web.takeSnapshot(with:nil) { image,error in
                print("SNAPSHOT_CHECK",image != nil)
                host.web.callAsyncJavaScript("const r=await appFetch('/api/organize',{method:'POST',body:JSON.stringify({transcript:'修改简历，然后投递小鹏汽车',existingTasks:[]})}); return {ok:r.ok,data:await r.json()};",arguments:[:],in:nil,in:.page) { result in
                    print("AI_CHECK",result)
                    host.web.evaluateJavaScript("commitDelete(notes[0].id);afterDeleteVisual();({remaining:notes.length,dom:document.querySelectorAll('.note').length})") { value,error in
                        print("DELETE_CHECK",value ?? "nil",error?.localizedDescription ?? "OK")
                        DispatchQueue.main.asyncAfter(deadline:.now()+0.4) {
                            print("STORE_CHECK",self.notes.count)
                            let point=NSScreen.main!.visibleFrame.center
                            self.application(NSApp,open:[URL(string:"cybersticky://create?x=\(point.x)&y=\(point.y)")!])
                            print("NEW_AFTER_DELETE_CHECK",self.notes.count)
                            if let note=self.notes.first { print("RIGHT_CLICK_POSITION_CHECK",abs(note.x+171-point.x)<1 && abs(note.y+215-point.y)<1) }
                            self.application(NSApp,open:[URL(string:"cybersticky://create?x=nan&y=0")!])
                            print("INVALID_POSITION_REJECTED",self.notes.count==1)
                            self.newNote()
                            print("MENU_CREATE_DISTINCT_POSITION",self.notes.count==2 && self.notes[0].x != self.notes[1].x)
                            DispatchQueue.main.asyncAfter(deadline:.now()+1){NSApp.terminate(nil)}
                        }
                    }
                }
            }
        }
    }
    func applicationWillTerminate(_ notification:Notification) {
        cancelPress();stopSpeech();saveTimer?.invalidate()
        unregisterShortcut()
        if appReady { persist() }
        if let m=globalMonitor { NSEvent.removeMonitor(m) }
        if let m=localMonitor { NSEvent.removeMonitor(m) }
        for t in deleteTimers.values { t.invalidate() }
    }
    func buildMenu() {
        status=NSStatusBar.system.statusItem(withLength:NSStatusItem.squareLength)
        status.button?.image=NSImage(systemSymbolName:"note.text",accessibilityDescription:"Cyber Sticky")
        let menu=NSMenu()
        menu.delegate=self
        for (title,action,key) in [("新建便利贴",#selector(newNote),"n"),("显示／隐藏便利贴",#selector(toggleNotes),""),("打开完整画布",#selector(openBoard),""),("启用桌面长按",#selector(toggleLongPress),""),("授权桌面空白识别",#selector(requestAccessibility),""),("导入旧 App 的便利贴…",#selector(importNotes),"")] {
            let item=NSMenuItem(title:title,action:action,keyEquivalent:key);item.target=self
            if action == #selector(toggleLongPress) { item.state=longPressEnabled ? .on:.off }
            menu.addItem(item)
        }
        let shortcut=NSMenuItem(title:"在鼠标处新建 · ⌥ 空格",action:#selector(toggleShortcut),keyEquivalent:"")
        shortcut.target=self
        shortcutItem=shortcut
        menu.insertItem(shortcut,at:3)
        menu.addItem(.separator())
        let quit=NSMenuItem(title:"退出 Cyber Sticky",action:#selector(quitApp),keyEquivalent:"q");quit.target=self;menu.addItem(quit)
        status.menu=menu
        menuNeedsUpdate(menu)
    }
    func menuNeedsUpdate(_ menu:NSMenu) {
        let trusted=AXIsProcessTrusted()
        status.button?.toolTip=trusted ? "Cyber Sticky" : "Cyber Sticky：桌面长按需要辅助功能权限"
        let entry=menu.items.first { $0.action == #selector(requestAccessibility) }
        entry?.title=trusted ? "桌面识别已授权" : "长按未授权 · 打开辅助功能设置…"
        entry?.isHidden=trusted
    }
    @objc func quitApp() { NSApp.terminate(nil) }
    // Register one shortcut instead of observing all key presses.
    func registerShortcut() {
        guard hotKey == nil else { return }
        let keyID=EventHotKeyID(signature:0x4353544B,id:1)
        var events=[kEventHotKeyPressed,kEventHotKeyReleased].map {
            EventTypeSpec(eventClass:OSType(kEventClassKeyboard),eventKind:UInt32($0))
        }
        let result=InstallEventHandler(GetApplicationEventTarget(),{ _,event,context in
            guard let event=event, let context=context else { return OSStatus(eventNotHandledErr) }
            var key=EventHotKeyID()
            guard GetEventParameter(event,EventParamName(kEventParamDirectObject),EventParamType(typeEventHotKeyID),nil,MemoryLayout<EventHotKeyID>.size,nil,&key)==noErr,
                  key.signature==0x4353544B, key.id==1 else { return OSStatus(eventNotHandledErr) }
            let app=Unmanaged<DesktopApp>.fromOpaque(context).takeUnretainedValue()
            app.shortcut(pressed:GetEventKind(event)==UInt32(kEventHotKeyPressed),at:NSEvent.mouseLocation)
            return noErr
        },2,&events,Unmanaged.passUnretained(self).toOpaque(),&hotKeyHandler)
        guard result==noErr, RegisterEventHotKey(UInt32(kVK_Space),UInt32(optionKey),keyID,GetApplicationEventTarget(),0,&hotKey)==noErr else {
            unregisterShortcut()
            shortcutItem?.title="⌥ 空格不可用 · 点击重试"
            return
        }
        shortcutItem?.state = .on
        shortcutItem?.title="启用快捷键 · ⌥ 空格"
    }
    func unregisterShortcut() {
        if let key=hotKey { UnregisterEventHotKey(key);hotKey=nil }
        if let handler=hotKeyHandler { RemoveEventHandler(handler);hotKeyHandler=nil }
        hotKeyDown=false
        shortcutItem?.state = .off
    }
    @objc func toggleShortcut() {
        if hotKey == nil { registerShortcut() } else { unregisterShortcut() }
    }
    func shortcut(pressed:Bool,at point:NSPoint) {
        if !pressed { hotKeyDown=false;return }
        guard !hotKeyDown else { return }
        hotKeyDown=true
        cancelPress()
        create(at:point,bringForward:true)
    }
    @objc func newNote() {
        if let point=lastDesktopPoint { create(at:point,bringForward:true);return }
        let screen=NSScreen.screens.first(where:{$0.frame.contains(NSEvent.mouseLocation)}) ?? NSScreen.main!
        let offset=CGFloat(notes.count%8)*24
        create(at:NSPoint(x:screen.visibleFrame.midX+offset,y:screen.visibleFrame.midY-offset),bringForward:true)
    }
    @objc func toggleNotes() {
        if hidden { showNotes();return }
        lowerNotes()
        hidden=true
        for host in hosts.values { host.window.orderOut(nil) }
    }
    func showNotes() {
        NSApp.unhide(nil)
        hidden=false
        if notes.isEmpty {
            let screen=NSScreen.screens.first { $0.frame.contains(NSEvent.mouseLocation) } ?? NSScreen.main
            if let center=screen?.visibleFrame.center { create(at:center,bringForward:true) }
        } else {
            for note in notes { raiseNote(note.id) }
        }
    }
    func raiseNote(_ id:String) {
        guard let w=hosts[id]?.window else { return }
        raised.insert(id)
        w.level = .normal
        w.orderFrontRegardless()
    }
    func lowerNotes() {
        for id in raised {
            hosts[id]?.window.level=NSWindow.Level(rawValue:Int(CGWindowLevelForKey(.desktopIconWindow))+1)
        }
        raised.removeAll()
    }
    @objc func toggleLongPress(_ sender:NSMenuItem) { longPressEnabled.toggle();sender.state=longPressEnabled ? .on:.off;cancelPress() }
    @objc func requestAccessibility() {
        guard !AXIsProcessTrusted() else{return}
        if let url=URL(string:"x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility") {
            NSWorkspace.shared.open(url)
        }
    }
    @objc func openBoard() {
        if board == nil { board=WebHost(app:self,note:nil) }
        board?.sync();NSApp.activate(ignoringOtherApps:true);board?.window.makeKeyAndOrderFront(nil)
    }
    @objc func importNotes() {
        let panel=NSOpenPanel();panel.allowedContentTypes=[.json];panel.allowsMultipleSelection=false
        NSApp.activate(ignoringOtherApps:true)
        guard panel.runModal() == .OK, let url=panel.url,let data=try? Data(contentsOf:url),let imported=try? JSONDecoder().decode([Sticky].self,from:data) else { return }
        for var n in imported where !notes.contains(where:{$0.id==n.id}) && notes.count<maxNotes { n.x=Double(NSEvent.mouseLocation.x);n.y=Double(NSEvent.mouseLocation.y);n=visible(n);notes.append(n);openNote(n) }
        persist();board?.sync()
    }
    func visible(_ note:Sticky, on target:NSScreen?=nil) -> Sticky {
        var n=note;let frame=NSRect(x:n.x,y:n.y,width:n.width ?? 342,height:n.height ?? 430)
        let screen=target ?? NSScreen.screens.max(by:{$0.visibleFrame.intersection(frame).area < $1.visibleFrame.intersection(frame).area}) ?? NSScreen.main!
        let bounds=screen.visibleFrame
        n.width=min(n.width ?? 342,Double(bounds.width));n.height=min(n.height ?? 430,Double(bounds.height))
        n.x=max(Double(bounds.minX),min(n.x,Double(bounds.maxX)-n.width!));n.y=max(Double(bounds.minY),min(n.y,Double(bounds.maxY)-n.height!))
        return n
    }
    @objc func screensChanged() {
        cancelPress()
        lastDesktopPoint=nil
        for i in notes.indices { notes[i]=visible(notes[i]);hosts[notes[i].id]?.window.setFrame(NSRect(x:notes[i].x,y:notes[i].y,width:notes[i].width!,height:notes[i].height!),display:true) }
        persist()
    }
    @objc func frontChanged(_ notification:Notification) {
        let app=notification.userInfo?[NSWorkspace.applicationUserInfoKey] as? NSRunningApplication
        if app?.bundleIdentifier != "com.apple.finder" { cancelPress() }
    }
    func openNote(_ note:Sticky) { guard hosts[note.id]==nil else{return};let host=WebHost(app:self,note:note);hosts[note.id]=host;if !hidden { host.window.orderFrontRegardless() } }
    func create(at point:NSPoint,bringForward:Bool=false) {
        guard notes.count<maxNotes,let screen=NSScreen.screens.first(where:{$0.frame.contains(point)}) else { return }
        if hidden { hidden=false;for host in hosts.values{host.window.orderFrontRegardless()} }
        let n=visible(Sticky(id:UUID().uuidString,createdAt:Date().timeIntervalSince1970*1000,x:point.x-171,y:point.y-215,color:"yellow",tilt:.string("0"),tasks:[],width:342,height:430),on:screen)
        notes.append(n);openNote(n);persist();board?.sync()
        if bringForward { raiseNote(n.id) }
    }
    func persist() {
        guard appReady, !testing else { return }
        do { try FileManager.default.createDirectory(at:dataURL.deletingLastPathComponent(),withIntermediateDirectories:true);try JSONEncoder().encode(notes).write(to:dataURL,options:.atomic) }
        catch { NSLog("Cyber Sticky: could not save notes: %@",error.localizedDescription) }
    }
    func receive(_ body:[String:Any],source:WebHost) {
        guard let values=body["notes"],JSONSerialization.isValidJSONObject(values),let data=try? JSONSerialization.data(withJSONObject:values),let incoming=try? JSONDecoder().decode([Sticky].self,from:data) else{return}
        if let scope=source.id {
            if let update=incoming.first(where:{$0.id==scope}) {
                guard notes.contains(where:{$0.id==scope}) || body["restore"] as? Bool == true else { source.sync();return }
                deleteTimers.removeValue(forKey:scope)?.invalidate()
                if let i=notes.firstIndex(where:{$0.id==scope}) { notes[i].tasks=update.tasks;notes[i].color=update.color }
                else if body["restore"] as? Bool == true { var restored=update;restored.x=source.window.frame.origin.x;restored.y=source.window.frame.origin.y;notes.append(visible(restored)) }
            } else {
                if speechHost === source { stopSpeech() }
                notes.removeAll{$0.id==scope}
                if deleteTimers[scope]==nil { deleteTimers[scope]=Timer.scheduledTimer(withTimeInterval:4.6,repeats:false) { [weak self] _ in self?.closeNote(scope) } }
            }
        } else {
            let old=Dictionary(uniqueKeysWithValues:notes.map{($0.id,$0)})
            notes=Array(incoming.prefix(maxNotes)).map { update in var n=update;if let previous=old[n.id]{n.x=previous.x;n.y=previous.y;n.width=previous.width;n.height=previous.height}else{n.x=NSEvent.mouseLocation.x-171;n.y=NSEvent.mouseLocation.y-215};return visible(n) }
            for id in hosts.keys where !notes.contains(where:{$0.id==id}) { if deleteTimers[id]==nil{deleteTimers[id]=Timer.scheduledTimer(withTimeInterval:4.6,repeats:false){[weak self] _ in self?.closeNote(id)}} }
            for n in notes { deleteTimers.removeValue(forKey:n.id)?.invalidate();openNote(n) }
        }
        persist()
        for host in hosts.values where host !== source { host.sync() }
        if board !== source { board?.sync() }
    }
    func closeNote(_ id:String) { guard !notes.contains(where:{$0.id==id}) else{return};raised.remove(id);deleteTimers.removeValue(forKey:id)?.invalidate();if let host=hosts.removeValue(forKey:id){if speechHost === host{stopSpeech()};host.dispose()} }
    func startManipulation(_ host:WebHost,resize:Bool,at point:NSPoint) {
        guard host.id != nil, NSEvent.pressedMouseButtons & 1 == 1 else {return}
        cancelPress()
        motionTimer?.invalidate()
        manipulation=(host,point,host.window.frame,resize)
        // WebKit may track the mouse in its own run loop. Sample only while held.
        let timer=Timer(timeInterval:1.0/60,repeats:true) { [weak self] timer in
            guard let self=self, self.manipulation != nil else {timer.invalidate();return}
            self.movePaper(to:NSEvent.mouseLocation)
            if NSEvent.pressedMouseButtons & 1 == 0 { self.finishMotion() }
        }
        motionTimer=timer
        RunLoop.main.add(timer,forMode:.common)
    }
    func movePaper(to point:NSPoint) {
        guard let m=manipulation else {return}
        var f=m.frame
        let dx=point.x-m.point.x,dy=point.y-m.point.y
        if m.resize {
            f.size.width=max(300,f.width+dx);f.size.height=max(360,f.height-dy);f.origin.y=m.frame.maxY-f.height
        } else { f.origin.x += dx;f.origin.y += dy }
        if f != m.host.window.frame { m.host.window.setFrame(f,display:true) }
    }
    func finishMotion() {
        motionTimer?.invalidate();motionTimer=nil
        defer { manipulation=nil }
        guard let m=manipulation,let i=notes.firstIndex(where:{$0.id==m.host.id}) else{return}
        let f=m.host.window.frame
        guard f != m.frame else {return}
        notes[i].x=f.origin.x;notes[i].y=f.origin.y
        notes[i].width=f.width;notes[i].height=f.height
        notes[i]=visible(notes[i])
        let n=notes[i]
        m.host.window.setFrame(NSRect(x:n.x,y:n.y,width:n.width!,height:n.height!),display:true)
        persist();board?.sync()
    }
    func observe(_ event:NSEvent) {
        let point=NSEvent.mouseLocation
        if event.type == .leftMouseDown || event.type == .rightMouseDown {
            lowerNotes()
            cancelPress()
            guard event.type == .leftMouseDown, event.clickCount == 1,
                  event.modifierFlags.intersection([.shift,.control,.command,.option]).isEmpty,
                  AXIsProcessTrusted(),NSScreen.screens.contains(where:{$0.visibleFrame.contains(point)}) else {return}
            if longPressEnabled { startPress(at:point) }
            return
        }
        if event.type == .leftMouseUp {
            if let p=pressPoint, hypot(point.x-p.x,point.y-p.y)<=8,
               NSWorkspace.shared.frontmostApplication?.bundleIdentifier == "com.apple.finder",
               desktopBlank(at:p) { lastDesktopPoint=p }
            cancelPress()
            if manipulation != nil { movePaper(to:point);finishMotion() }
            return
        }
        if event.type == .leftMouseDragged {
            movePaper(to:point)
            if let p=pressPoint,hypot(point.x-p.x,point.y-p.y)>8 { cancelPress() }
            return
        }
    }
    func startPress(at point:NSPoint) {
        cancelPress()
        pressPoint=point
        ringTimer=Timer.scheduledTimer(withTimeInterval:0.14,repeats:false) { [weak self] _ in
            guard let self=self,self.stillHolding(point),self.desktopBlank(at:point),self.stillHolding(point) else{return}
            self.showRing(at:point)
        }
        pressTimer=Timer.scheduledTimer(withTimeInterval:1.0,repeats:false) { [weak self] _ in
            guard let self=self,let p=self.pressPoint else{return}
            self.cancelPress()
            guard self.stillHolding(p),self.desktopBlank(at:p),self.stillHolding(p) else{return}
            self.lastDesktopPoint=p
            self.create(at:p,bringForward:true)
        }
    }
    func stillHolding(_ p:NSPoint) -> Bool {
        let now=NSEvent.mouseLocation
        return NSEvent.pressedMouseButtons == 1 && hypot(now.x-p.x,now.y-p.y)<=8 &&
            NSEvent.modifierFlags.intersection([.shift,.control,.command,.option]).isEmpty
    }
    func showRing(at p:NSPoint) {
        let panel=NSPanel(contentRect:NSRect(x:p.x-30,y:p.y-30,width:60,height:60),
                          styleMask:[.borderless,.nonactivatingPanel],backing:.buffered,defer:false)
        panel.backgroundColor = .clear
        panel.isOpaque=false;panel.hasShadow=false;panel.ignoresMouseEvents=true
        panel.hidesOnDeactivate=false;panel.level = .floating
        panel.collectionBehavior=[.canJoinAllSpaces,.ignoresCycle,.stationary]
        let view=NSView(frame:NSRect(x:0,y:0,width:60,height:60))
        view.wantsLayer=true
        panel.contentView=view
        let shape=CAShapeLayer()
        shape.frame=view.bounds
        shape.path=CGPath(ellipseIn:CGRect(x:10,y:10,width:40,height:40),transform:nil)
        let ink=NSColor(srgbRed:214/255,green:95/255,blue:61/255,alpha:1)
        shape.strokeColor=ink.cgColor;shape.fillColor=nil;shape.lineWidth=2;shape.opacity=0.9
        let halo=CAShapeLayer()
        halo.path=CGPath(ellipseIn:CGRect(x:5,y:5,width:50,height:50),transform:nil)
        halo.lineWidth=8;halo.fillColor=nil;halo.strokeColor=ink.withAlphaComponent(0.095).cgColor
        shape.addSublayer(halo)
        view.layer?.addSublayer(shape)
        let scale=CABasicAnimation(keyPath:"transform.scale")
        scale.fromValue=0.45;scale.toValue=1
        let fade=CABasicAnimation(keyPath:"opacity")
        fade.fromValue=0.35;fade.toValue=0.9
        for animation in [scale,fade] {
            animation.duration=max(0.05,pressTimer?.fireDate.timeIntervalSinceNow ?? 0.86)
            shape.add(animation,forKey:animation.keyPath)
        }
        ring=panel
        panel.orderFrontRegardless()
    }
    func cancelPress() {
        pressTimer?.invalidate();pressTimer=nil;pressPoint=nil
        ringTimer?.invalidate();ringTimer=nil
        ring?.orderOut(nil);ring=nil
    }
    func desktopBlank(at p:NSPoint) -> Bool {
        guard AXIsProcessTrusted(), NSScreen.screens.contains(where:{$0.visibleFrame.contains(p)}) else{return false}
        if hosts.values.contains(where:{$0.window.isVisible && $0.window.frame.contains(p)}) { return false }
        let top=NSScreen.screens.first?.frame.maxY ?? 0
        let cg=CGPoint(x:p.x,y:top-p.y)
        // Transparent overlays can cover the whole display. Check the actual hit
        // and its Finder ancestry instead of inferring it from window rectangles.
        let system=AXUIElementCreateSystemWide()
        AXUIElementSetMessagingTimeout(system,0.1)
        var element:AXUIElement?
        var pid:pid_t=0
        guard AXUIElementCopyElementAtPosition(system,Float(cg.x),Float(cg.y),&element) == .success,
              var el=element, AXUIElementGetPid(el,&pid) == .success,
              NSRunningApplication(processIdentifier:pid)?.bundleIdentifier == "com.apple.finder" else {return false}
        let containers=[kAXGroupRole,kAXScrollAreaRole,kAXListRole,kAXLayoutAreaRole]
        for depth in 0..<5 {
            AXUIElementSetMessagingTimeout(el,0.08)
            var role:CFTypeRef?
            guard AXUIElementCopyAttributeValue(el,kAXRoleAttribute as CFString,&role) == .success,
                  let name=role as? String else{return false}
            if name == kAXApplicationRole { return depth > 0 }
            guard containers.contains(name) else {return false}
            var attributes:CFArray?
            guard AXUIElementCopyAttributeNames(el,&attributes) == .success,let keys=attributes as? [String],
                  !keys.contains("AXFilename"),!keys.contains("AXURL") else {return false}
            var parent:CFTypeRef?
            guard AXUIElementCopyAttributeValue(el,kAXParentAttribute as CFString,&parent) == .success,
                  let next=parent,CFGetTypeID(next)==AXUIElementGetTypeID() else{return false}
            el=next as! AXUIElement
        }
        return false
    }
    func organize(_ body:[String:Any],host:WebHost) {
        guard let token=body["token"] as? String,let payload=body["body"],let data=try? JSONSerialization.data(withJSONObject:payload) else{return}
        var request=URLRequest(url:URL(string:"https://api.pangyilin.com/api/organize")!);request.httpMethod="POST";request.httpBody=data;request.setValue("application/json",forHTTPHeaderField:"Content-Type");request.timeoutInterval=22
        URLSession.shared.dataTask(with:request) { [weak self,weak host] data,response,error in
            guard let self=self,let host=host else{return}
            let status=(response as? HTTPURLResponse)?.statusCode ?? 503
            let ok=error==nil && (response as? HTTPURLResponse)?.statusCode==200
            let object=(data.flatMap{try? JSONSerialization.jsonObject(with:$0)} as? [String:Any]) ?? ["error":error?.localizedDescription ?? "AI 暂时没有整理成功"]
            let text=String(data:(try? JSONSerialization.data(withJSONObject:object)) ?? Data("{}".utf8),encoding:.utf8)!
            DispatchQueue.main.async { host.web.evaluateJavaScript("window.desktopResponse(\(self.json(token)),\(ok),\(text),\(status))",completionHandler:nil) }
        }.resume()
    }
    func startSpeech(_ host:WebHost) {
        stopSpeech();speechHost=host;let generation=speechGeneration
        SFSpeechRecognizer.requestAuthorization { [weak self,weak host] auth in
            guard let self=self,let host=host else{return}
            AVCaptureDevice.requestAccess(for:.audio) { allowed in
                DispatchQueue.main.async {
                    guard generation==self.speechGeneration else{return}
                    guard auth == .authorized && allowed else{self.speechError("请在系统设置中允许麦克风和语音识别",host:host);return}
                    self.beginSpeech(host)
                }
            }
        }
    }
    func beginSpeech(_ host:WebHost) {
        guard let recognizer=SFSpeechRecognizer(locale:Locale(identifier:"zh-CN")),recognizer.isAvailable else{speechError("语音识别暂时不可用，请稍后重试",host:host);return}
        let audio=AVAudioEngine();let input=audio.inputNode;let request=SFSpeechAudioBufferRecognitionRequest();request.shouldReportPartialResults=true
        let format=input.outputFormat(forBus:0)
        guard format.sampleRate>0 else{speechError("未找到可用的麦克风",host:host);return}
        input.installTap(onBus:0,bufferSize:1024,format:format){buffer,_ in request.append(buffer)}
        engine=audio;speechRequest=request;let generation=speechGeneration
        speechTask=recognizer.recognitionTask(with:request) { [weak self,weak host] result,error in
            guard let self=self,let host=host else{return}
            DispatchQueue.main.async {
                guard generation==self.speechGeneration else{return}
                if let result=result { host.web.evaluateJavaScript("window.desktopSpeech(\(self.json(result.bestTranscription.formattedString)),\(result.isFinal),null)",completionHandler:nil);if result.isFinal{self.stopSpeech()} }
                else if let error=error { self.speechError(error.localizedDescription,host:host);self.stopSpeech() }
            }
        }
        do { audio.prepare();try audio.start() } catch { speechError(error.localizedDescription,host:host);stopSpeech() }
    }
    func speechError(_ message:String,host:WebHost) { host.web.evaluateJavaScript("window.desktopSpeech('',false,\(json(message)))",completionHandler:nil) }
    func stopSpeech() {
        speechGeneration += 1
        speechHost?.web.evaluateJavaScript("window.desktopSpeechEnded?.()",completionHandler:nil)
        if let audio=engine { audio.stop();audio.inputNode.removeTap(onBus:0) }
        speechRequest?.endAudio();speechTask?.cancel();engine=nil;speechRequest=nil;speechTask=nil;speechHost=nil
    }
}

extension CGRect { var area:CGFloat { isNull ? 0:width*height };var center:NSPoint{NSPoint(x:midX,y:midY)} }
let application=NSApplication.shared
let delegate=DesktopApp()
application.delegate=delegate
application.run()
