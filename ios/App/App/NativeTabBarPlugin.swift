import Foundation
import UIKit
import Capacitor

// Lokalny plugin Capacitora: dolne menu jako natywny UITabBar nad WKWebView.
// Powód (prośba właściciela 2026-12-03): prawdziwy Liquid Glass działa tylko na
// natywnych elementach iOS 26; rozmycie w CSS go nie odtworzy. Na iOS < 26 i na iPadzie
// plugin zgłasza brak wsparcia i aplikacja zostaje przy menu z WebView.
//
// Pasek nie nawiguje sam: wysyła zdarzenie "select", a trasę zmienia React
// Router. Widoczność też należy do warstwy web (src/hooks/useNativeTabBar.ts):
// natywny widok leży nad całą stroną, więc chowa się, gdy menu zasłania arkusz,
// dialog albo przewodnik.
//
// JS: registerPlugin('NativeTabBar'), patrz src/lib/native-tab-bar.ts.
// Rejestracja instancji w BridgeViewController (jak TimerSoundPlugin).
@objc(NativeTabBarPlugin)
public class NativeTabBarPlugin: CAPPlugin, CAPBridgedPlugin, UITabBarDelegate {
    public let identifier = "NativeTabBarPlugin"
    public let jsName = "NativeTabBar"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "isSupported", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "configure", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setSelected", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setVisible", returnType: CAPPluginReturnPromise),
    ]

    private var tabBar: UITabBar?
    private var itemIds: [String] = []
    private var wantsVisible = false
    // UITabBar przypięty do bezpiecznego marginesu rysuje taflę 21 pt nad nim;
    // menu z WebView stoi 12 pt nad marginesem.
    private static let platterDrop: CGFloat = 9

    private var loadingObservation: NSKeyValueObservation?

    // Przeładowanie strony (aktualizacja, błąd procesu WebView) niszczy kod, który
    // steruje paskiem, więc pasek chowa się sam, gdy WebView zaczyna ładować nowy
    // dokument. Nowa strona skonfiguruje go od nowa. Jeśli stara strona jednak
    // została (pobieranie pliku), po końcu ładowania dostaje "reset" i pokazuje go znów.
    override public func load() {
        loadingObservation = bridge?.webView?.observe(\.isLoading, options: [.new]) { [weak self] _, change in
            guard let loading = change.newValue else { return }
            DispatchQueue.main.async {
                guard let self = self else { return }
                if loading {
                    self.hideNow()
                } else {
                    self.notifyListeners("reset", data: [:])
                }
            }
        }
    }

    private func hideNow() {
        wantsVisible = false
        guard let bar = tabBar else { return }
        bar.layer.removeAllAnimations()
        bar.alpha = 0
        bar.isHidden = true
        bar.isUserInteractionEnabled = false
    }

    // Tylko iPhone: na iPadzie pasek nie był sprawdzony (inne wymiary tafli),
    // więc iPad zostaje przy menu z WebView.
    private var supported: Bool {
        guard UIDevice.current.userInterfaceIdiom == .phone else { return false }
        if #available(iOS 26.0, *) { return true }
        return false
    }

    @objc func isSupported(_ call: CAPPluginCall) {
        call.resolve(["supported": supported])
    }

    @objc func configure(_ call: CAPPluginCall) {
        guard supported else {
            call.reject("Native tab bar needs iOS 26")
            return
        }
        guard let rawItems = call.getArray("items") as? [[String: Any]], !rawItems.isEmpty else {
            call.reject("items are required")
            return
        }
        let selectedId = call.getString("selectedId")
        let dark = call.getBool("dark") ?? true
        let tint = Self.color(call.getObject("tint"))

        DispatchQueue.main.async { [weak self] in
            guard let self = self, let host = self.bridge?.viewController?.view else {
                call.reject("No host view")
                return
            }
            let bar = self.tabBar ?? self.makeBar(in: host)
            self.itemIds = rawItems.map { ($0["id"] as? String) ?? "" }
            bar.items = rawItems.enumerated().map { index, raw in
                let image = UIImage(named: (raw["icon"] as? String) ?? "")
                return UITabBarItem(title: raw["title"] as? String, image: image, tag: index)
            }
            bar.overrideUserInterfaceStyle = dark ? .dark : .light
            if let tint = tint { bar.tintColor = tint }
            self.select(selectedId, in: bar)
            host.layoutIfNeeded()
            call.resolve([
                "height": bar.frame.height,
                "bottomOffset": max(0, host.bounds.height - bar.frame.maxY),
            ])
        }
    }

    @objc func setSelected(_ call: CAPPluginCall) {
        let id = call.getString("id")
        DispatchQueue.main.async { [weak self] in
            if let self = self, let bar = self.tabBar { self.select(id, in: bar) }
            call.resolve()
        }
    }

    @objc func setVisible(_ call: CAPPluginCall) {
        let visible = call.getBool("visible") ?? false
        let animated = call.getBool("animated") ?? true
        DispatchQueue.main.async { [weak self] in
            guard let self = self, let bar = self.tabBar else {
                call.resolve()
                return
            }
            self.wantsVisible = visible
            if visible { bar.isHidden = false }
            bar.isUserInteractionEnabled = visible
            UIView.animate(withDuration: animated ? 0.16 : 0, delay: 0, options: [.beginFromCurrentState, .curveEaseOut]) {
                bar.alpha = visible ? 1 : 0
            } completion: { _ in
                // Chowanie mogło zostać odwołane w trakcie animacji.
                if !self.wantsVisible { bar.isHidden = true }
            }
            call.resolve()
        }
    }

    public func tabBar(_ tabBar: UITabBar, didSelect item: UITabBarItem) {
        guard item.tag >= 0, item.tag < itemIds.count else { return }
        notifyListeners("select", data: ["id": itemIds[item.tag]])
    }

    private func makeBar(in host: UIView) -> UITabBar {
        let bar = PassthroughTabBar()
        bar.translatesAutoresizingMaskIntoConstraints = false
        bar.delegate = self
        bar.alpha = 0
        bar.isHidden = true
        bar.isUserInteractionEnabled = false
        host.addSubview(bar)
        NSLayoutConstraint.activate([
            bar.leadingAnchor.constraint(equalTo: host.leadingAnchor),
            bar.trailingAnchor.constraint(equalTo: host.trailingAnchor),
            // Tafla paska trafia dokładnie w miejsce menu z WebView (12 pt nad
            // bezpiecznym marginesem + jego wysokość), więc podmiana jednego na
            // drugie nie przesuwa menu, a paski aplikacji nad nim zostają na miejscu.
            bar.bottomAnchor.constraint(equalTo: host.safeAreaLayoutGuide.bottomAnchor, constant: Self.platterDrop),
        ])
        tabBar = bar
        return bar
    }

    private func select(_ id: String?, in bar: UITabBar) {
        guard let id = id, let index = itemIds.firstIndex(of: id), let items = bar.items, index < items.count else {
            bar.selectedItem = nil
            return
        }
        bar.selectedItem = items[index]
    }

    private static func color(_ value: JSObject?) -> UIColor? {
        guard let value = value,
              let red = (value["r"] as? NSNumber)?.doubleValue,
              let green = (value["g"] as? NSNumber)?.doubleValue,
              let blue = (value["b"] as? NSNumber)?.doubleValue else {
            return nil
        }
        return UIColor(red: red / 255, green: green / 255, blue: blue / 255, alpha: 1)
    }
}

// Rama UITabBar jest szersza i wyższa niż widoczna tafla. Dotyk poza taflą
// należy do strony pod spodem, nie do pustego marginesu paska.
private final class PassthroughTabBar: UITabBar {
    override func point(inside point: CGPoint, with event: UIEvent?) -> Bool {
        subviews.contains { !$0.isHidden && $0.alpha > 0.01 && $0.frame.contains(point) }
    }
}
