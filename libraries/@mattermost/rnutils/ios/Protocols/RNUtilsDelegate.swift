import UIKit

@objc public protocol RNUtilsDelegate {
    @objc(prefersVerticalBar:) func prefersVerticalBar(_ traits: UITraitCollection) -> Bool
    func sendEvent(name: String, result: Dictionary<String, Any>?)
}
