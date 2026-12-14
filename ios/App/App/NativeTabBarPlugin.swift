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
// Wersja 2 (2026-12-04, decyzja właściciela): pozycja z `prominent` to przycisk
// akcji „Trening" pośrodku. Rysujemy go jako osobny okrągły przycisk nad taflą,
// a w pasku zostaje pod nim tylko podpis. Przycisk nie jest zakładką: wysyła
// "select" i nigdy nie zostaje zaznaczony.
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

    // Web sprawdza ten numer: starszy build nie zna przycisku akcji ani ikony
    // TabWorkout, więc zostaje przy menu z WebView (NATIVE_TAB_BAR_MIN_VERSION).
    private static let version = 2

    private var tabBar: PassthroughTabBar?
    private var itemIds: [String] = []
    private var selectedId: String?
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
        call.resolve(["supported": supported, "version": Self.version])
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
        let onTint = Self.color(call.getObject("onTint"))

        DispatchQueue.main.async { [weak self] in
            guard let self = self, let host = self.bridge?.viewController?.view else {
                call.reject("No host view")
                return
            }
            let bar = self.tabBar ?? self.makeBar(in: host)
            self.itemIds = rawItems.map { ($0["id"] as? String) ?? "" }
            var action: (index: Int, title: String?, image: UIImage?)?
            bar.items = rawItems.enumerated().map { index, raw in
                let title = raw["title"] as? String
                let image = UIImage(named: (raw["icon"] as? String) ?? "")
                guard action == nil, (raw["prominent"] as? Bool) == true else {
                    return UITabBarItem(title: title, image: image, tag: index)
                }
                // Pod przyciskiem akcji zostaje sam podpis: bez ikony i bez roli
                // zakładki dla VoiceOver (czytnik widzi przycisk).
                action = (index, title, image)
                let placeholder = UITabBarItem(title: title, image: Self.blankIcon, tag: index)
                placeholder.isAccessibilityElement = false
                return placeholder
            }
            bar.overrideUserInterfaceStyle = dark ? .dark : .light
            if let tint = tint { bar.tintColor = tint }
            if let action = action {
                let id = self.itemIds[action.index]
                bar.setAction(index: action.index, title: action.title, image: action.image, tint: tint, onTint: onTint) { [weak self] in
                    self?.notifyListeners("select", data: ["id": id])
                }
            } else {
                bar.clearAction()
            }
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
        // Podpis pod przyciskiem akcji da się wybrać przeciągnięciem po pasku.
        // To dalej akcja, nie zakładka: zaznaczenie wraca na bieżący ekran.
        if let bar = self.tabBar, bar.actionIndex == item.tag {
            let current = selectedId
            DispatchQueue.main.async { [weak self] in self?.select(current, in: bar) }
        }
    }

    private func makeBar(in host: UIView) -> PassthroughTabBar {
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

    private func select(_ id: String?, in bar: PassthroughTabBar) {
        guard let id = id, let index = itemIds.firstIndex(of: id), let items = bar.items, index < items.count,
              index != bar.actionIndex else {
            selectedId = nil
            bar.selectedItem = nil
            return
        }
        selectedId = id
        bar.selectedItem = items[index]
    }

    // Przezroczysta ikona o rozmiarze pozostałych: podpis pod przyciskiem akcji
    // stoi na tej samej linii co podpisy zakładek.
    private static let blankIcon: UIImage = UIGraphicsImageRenderer(size: CGSize(width: 24, height: 24)).image { _ in }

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
// Pasek prowadzi też przycisk akcji: koło nad środkową kolumną tafli. Cała ta
// kolumna (koło i podpis pod nim) należy do przycisku, więc tap nie zaznacza
// pozycji w pasku.
//
// Koło NIE jest widokiem paska, tylko jego sąsiadem warstwę wyżej. Szkło paska
// załamuje wszystko, co leży w pasku: przesuwająca się soczewka zaznaczenia
// rozmazywała koło w limonkowe smugi (zgłoszenie właściciela 2026-12-04).
private final class PassthroughTabBar: UITabBar {
    private static let knobSize: CGFloat = 48
    private static let knobOverhang: CGFloat = 12
    private static let inlineInset: CGFloat = 6

    private(set) var actionIndex: Int?
    private var actionTitle: String?
    private var actionButton: UIButton?
    private var placement: (x: NSLayoutConstraint, y: NSLayoutConstraint, size: NSLayoutConstraint, square: NSLayoutConstraint)?
    private var actionArea: CGRect = .null
    private var onAction: (() -> Void)?

    // Widoczność i dotyk koła idą za paskiem (także w animacji pokazania i schowania).
    override var alpha: CGFloat { didSet { actionButton?.alpha = alpha } }
    override var isHidden: Bool { didSet { actionButton?.isHidden = isHidden } }
    override var isUserInteractionEnabled: Bool {
        didSet { actionButton?.isUserInteractionEnabled = isUserInteractionEnabled }
    }

    func setAction(index: Int, title: String?, image: UIImage?, tint: UIColor?, onTint: UIColor?, handler: @escaping () -> Void) {
        actionIndex = index
        actionTitle = title
        onAction = handler
        let button = actionButton ?? makeActionButton()
        var config = button.configuration ?? UIButton.Configuration.filled()
        config.image = image?.withRenderingMode(.alwaysTemplate)
        config.baseBackgroundColor = tint ?? tintColor
        config.baseForegroundColor = onTint ?? .black
        button.configuration = config
        button.accessibilityLabel = title
        button.overrideUserInterfaceStyle = overrideUserInterfaceStyle
        attachActionButton()
        setNeedsLayout()
    }

    func clearAction() {
        actionIndex = nil
        actionTitle = nil
        onAction = nil
        actionArea = .null
        detachActionButton()
        actionButton = nil
    }

    private func makeActionButton() -> UIButton {
        var config = UIButton.Configuration.filled()
        config.cornerStyle = .capsule
        config.contentInsets = .zero
        let button = UIButton(configuration: config, primaryAction: UIAction { [weak self] _ in self?.onAction?() })
        button.layer.shadowColor = UIColor.black.cgColor
        button.layer.shadowOpacity = 0.28
        button.layer.shadowRadius = 8
        button.layer.shadowOffset = CGSize(width: 0, height: 4)
        button.alpha = alpha
        button.isHidden = isHidden
        button.isUserInteractionEnabled = isUserInteractionEnabled
        actionButton = button
        return button
    }

    private func attachActionButton() {
        guard let button = actionButton, let host = superview, button.superview !== host else { return }
        detachActionButton()
        button.translatesAutoresizingMaskIntoConstraints = false
        host.insertSubview(button, aboveSubview: self)
        // Po obrocie UIKit potrafi przesunąć cały pasek już po layoutSubviews.
        // Wiążemy koło z paskiem, a nie z pozycją ekranu z poprzedniej klatki.
        let x = button.centerXAnchor.constraint(equalTo: leftAnchor)
        let y = button.centerYAnchor.constraint(equalTo: topAnchor)
        let size = button.widthAnchor.constraint(equalToConstant: Self.knobSize)
        let square = button.heightAnchor.constraint(equalTo: button.widthAnchor)
        placement = (x, y, size, square)
        NSLayoutConstraint.activate([x, y, size, square])
    }

    private func detachActionButton() {
        if let placement {
            NSLayoutConstraint.deactivate([placement.x, placement.y, placement.size, placement.square])
        }
        placement = nil
        actionButton?.removeFromSuperview()
    }

    override func didMoveToSuperview() {
        super.didMoveToSuperview()
        if superview == nil { detachActionButton() } else { attachActionButton() }
    }

    // Widoczna tafla: wszystko, co pasek rysuje sam.
    private var platterFrame: CGRect {
        subviews
            .filter { !$0.isHidden && $0.alpha > 0.01 }
            .reduce(CGRect.null) { $0.union($1.frame) }
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        guard let placement, let index = actionIndex,
              let items = items, index < items.count else { return }
        // Telefon poziomo: pasek stawia podpis obok ikony, czyli dokładnie tam,
        // gdzie stoi koło. Podpis wtedy znika (czytnik ekranu dalej czyta
        // przycisk), a koło siada w środku tafli zamiast nad nią wystawać.
        let inline = traitCollection.verticalSizeClass == .compact
        let wantedTitle = inline ? nil : actionTitle
        if items[index].title != wantedTitle { items[index].title = wantedTitle }
        // Pasek układa swoje pozycje dopiero po tym wywołaniu; koło potrzebuje ich już teraz.
        subviews.forEach { $0.layoutIfNeeded() }
        let platter = platterFrame
        guard !platter.isNull, platter.width > 0 else { return }
        let column = actionColumn(index: index, count: items.count, platter: platter)
        let centerX = (column.minX + column.maxX) / 2
        let size = inline ? min(Self.knobSize, platter.height - Self.inlineInset * 2) : Self.knobSize
        let top = inline ? platter.midY - size / 2 : platter.minY - Self.knobOverhang
        guard size > 0 else { return }
        let x = centerX - bounds.minX
        let y = top + size / 2 - bounds.minY
        if placement.x.constant != x { placement.x.constant = x }
        if placement.y.constant != y { placement.y.constant = y }
        if placement.size.constant != size { placement.size.constant = size }
        let areaTop = min(top, platter.minY)
        actionArea = CGRect(x: column.minX, y: areaTop, width: column.maxX - column.minX, height: platter.maxY - areaTop)
    }

    // Kolumna pozycji akcji. Szerokości kolumn zależą od podpisów (poziomo są
    // wyraźnie różne), więc bierzemy ją z widoku pozycji, który pasek ułożył sam.
    // Gdy system zmieni budowę paska i widoków nie znajdziemy: równe kolumny tafli.
    private func actionColumn(index: Int, count: Int, platter: CGRect) -> (minX: CGFloat, maxX: CGFloat) {
        if let slots = Self.itemSlots(in: self, count: count) {
            let frames = slots.map { $0.convert($0.bounds, to: self) }.sorted { $0.minX < $1.minX }
            let ordered = effectiveUserInterfaceLayoutDirection == .rightToLeft ? Array(frames.reversed()) : frames
            let frame = ordered[index]
            if frame.width > 0, platter.minX - 1 <= frame.minX, frame.maxX <= platter.maxX + 1 {
                return (frame.minX, frame.maxX)
            }
        }
        let width = platter.width / CGFloat(count)
        return (platter.minX + width * CGFloat(index), platter.minX + width * CGFloat(index + 1))
    }

    private static func itemSlots(in view: UIView, count: Int) -> [UIView]? {
        let own = view.subviews.filter { String(describing: type(of: $0)).contains("TabButton") }
        if own.count == count { return own }
        for child in view.subviews {
            if let found = itemSlots(in: child, count: count) { return found }
        }
        return nil
    }

    override func point(inside point: CGPoint, with event: UIEvent?) -> Bool {
        if actionArea.contains(point) { return true }
        return subviews.contains { !$0.isHidden && $0.alpha > 0.01 && $0.frame.contains(point) }
    }

    // Tap w podpis pod kołem też jest akcją: trafia do przycisku, nie do paska.
    override func hitTest(_ point: CGPoint, with event: UIEvent?) -> UIView? {
        if let button = actionButton, !isHidden, isUserInteractionEnabled, alpha > 0.01, actionArea.contains(point) {
            return button
        }
        return super.hitTest(point, with: event)
    }
}
