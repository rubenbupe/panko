// swift-tools-version: 6.0
import PackageDescription

let package = Package(
    name: "PankoKit",
    defaultLocalization: "es",
    platforms: [.iOS(.v17), .macOS(.v14)],
    products: [
        .library(name: "PankoKit", targets: ["PankoKit"]),
    ],
    targets: [
        .target(name: "PankoKit"),
        .testTarget(name: "PankoKitTests", dependencies: ["PankoKit"]),
    ]
)
