import PhotosUI
import SwiftUI
import UniformTypeIdentifiers

/// An expense's receipt: adding one, viewing it and splitting it by item.
struct ReceiptSection: View {
    let entry: LedgerEntry
    let group: Group
    @Environment(AppModel.self) private var model
    @State private var busy: LocalizedStringResource?
    @State private var picksPhoto = false
    @State private var photo: PhotosPickerItem?
    @State private var picksFile = false
    @State private var usesCamera = false

    var body: some View {
        Section {
            if let receipt = entry.receipt {
                if let merchant = receipt.merchant { LabeledContent("Merchant", value: merchant) }
                if receipt.needsReview {
                    Text(
                        receipt.items.isEmpty
                            ? "Receipt saved. Add its items to split them."
                            : "Assign each item, then apply to update the expense shares."
                    )
                    .foregroundStyle(Theme.pending)
                }
                NavigationLink("Split by item") { ItemizeView(entry: entry, group: group) }
                NavigationLink("View receipt") {
                    ReceiptImageView(groupId: entry.groupId, receiptId: receipt.receiptId)
                }
                ActionButton("Read receipt again") {
                    run("Reading receipt…") {
                        await model.perform(
                            .reparseReceipt(groupId: entry.groupId, receiptId: receipt.receiptId))
                    }
                }
                addMenu("Replace receipt")
            } else {
                addMenu("Upload receipt")
                NavigationLink("Enter items by hand") { ItemizeView(entry: entry, group: group) }
            }
            if let busy {
                HStack {
                    ProgressView()
                    Text(busy).foregroundStyle(Theme.textSecondary)
                }
            }
        } header: {
            Text("Receipt").textCase(nil)
        }
        .disabled(busy != nil)
    }

    private func addMenu(_ title: LocalizedStringResource) -> some View {
        Menu {
            if UIImagePickerController.isSourceTypeAvailable(.camera) {
                Button("Take photo", systemImage: "camera") { usesCamera = true }
            }
            Button("Choose photo", systemImage: "photo") { picksPhoto = true }
            Button("Choose file", systemImage: "folder") { picksFile = true }
        } label: {
            Text(title)
        }
        .foregroundStyle(Theme.link)
        .photosPicker(isPresented: $picksPhoto, selection: $photo, matching: .images)
        .onChange(of: photo) { _, picked in
            guard let picked else { return }
            photo = nil
            run("Uploading…") {
                guard let data = try? await picked.loadTransferable(type: Data.self) else {
                    model.failure = Failure(
                        title: String(localized: "Could not upload the receipt"),
                        message: String(localized: "That photo could not be read."))
                    return
                }
                await upload(.receipt(photo: data))
            }
        }
        .fileImporter(isPresented: $picksFile, allowedContentTypes: [.image, .plainText]) { result in
            guard let data = model.read(result), let url = try? result.get() else { return }
            let isText = UTType(filenameExtension: url.pathExtension)?.conforms(to: .text) == true
            let file =
                isText
                ? UploadFile(name: url.lastPathComponent, mimeType: "text/plain", data: data)
                : UploadFile.receipt(photo: data)
            run("Uploading…") { await upload(file) }
        }
        .fullScreenCover(isPresented: $usesCamera) {
            Camera { image in
                usesCamera = false
                guard let data = image?.jpegData(compressionQuality: 0.8) else { return }
                run("Uploading…") {
                    await upload(UploadFile(name: "receipt.jpg", mimeType: "image/jpeg", data: data))
                }
            }
            .ignoresSafeArea()
        }
    }

    private func upload(_ file: UploadFile?) async {
        guard let file else {
            model.failure = Failure(
                title: String(localized: "Could not upload the receipt"),
                message: String(
                    localized: "Unsupported format. Choose a JPEG, PNG, WebP, or text file."))
            return
        }
        // The server can only attach a receipt to an expense it has seen.
        if entry.unsynced { await model.sync() }
        await model.perform(.uploadReceipt(entry, file: file))
    }

    private func run(_ label: LocalizedStringResource, _ work: @escaping () async -> Void) {
        busy = label
        Task {
            await work()
            busy = nil
        }
    }
}

extension UploadFile {
    /// Photos are sent as they are when the server reads their format, and as JPEG otherwise.
    static func receipt(photo data: Data) -> UploadFile? {
        let type = CGImageSourceCreateWithData(data as CFData, nil)
            .flatMap(CGImageSourceGetType).flatMap { UTType($0 as String) }
        if let type, [.jpeg, .png, .webP].contains(type), let mime = type.preferredMIMEType {
            return UploadFile(name: "receipt", mimeType: mime, data: data)
        }
        return UIImage(data: data)?.jpegData(compressionQuality: 0.8).map {
            UploadFile(name: "receipt.jpg", mimeType: "image/jpeg", data: $0)
        }
    }
}

extension AppModel {
    /// The contents of a picked file, reporting a failure to read it.
    func read(_ picked: Result<URL, any Error>) -> Data? {
        do {
            let url = try picked.get()
            let isScoped = url.startAccessingSecurityScopedResource()
            defer { if isScoped { url.stopAccessingSecurityScopedResource() } }
            return try Data(contentsOf: url)
        } catch {
            failure = Failure(
                title: String(localized: "Could not open the file"),
                message: String(localized: "It may have moved or be damaged."))
            return nil
        }
    }

    /// The text of a picked file. Banks also export in the older Windows encoding.
    func readText(_ picked: Result<URL, any Error>) -> String? {
        read(picked).flatMap {
            String(data: $0, encoding: .utf8) ?? String(data: $0, encoding: .windowsCP1252)
        }
    }
}

private struct Camera: UIViewControllerRepresentable {
    let onDone: (UIImage?) -> Void

    func makeCoordinator() -> Coordinator { Coordinator(onDone: onDone) }

    func makeUIViewController(context: Context) -> UIImagePickerController {
        let picker = UIImagePickerController()
        picker.sourceType = .camera
        picker.delegate = context.coordinator
        return picker
    }

    func updateUIViewController(_: UIImagePickerController, context _: Context) {}

    final class Coordinator: NSObject, UIImagePickerControllerDelegate, UINavigationControllerDelegate {
        let onDone: (UIImage?) -> Void
        init(onDone: @escaping (UIImage?) -> Void) { self.onDone = onDone }

        func imagePickerController(
            _: UIImagePickerController,
            didFinishPickingMediaWithInfo info: [UIImagePickerController.InfoKey: Any]
        ) { onDone(info[.originalImage] as? UIImage) }

        func imagePickerControllerDidCancel(_: UIImagePickerController) { onDone(nil) }
    }
}

private struct ReceiptImageView: View {
    let groupId: String
    let receiptId: String
    @Environment(AppModel.self) private var model
    @State private var receipt: ReceiptImage?
    @State private var failed = false

    var body: some View {
        SwiftUI.Group {
            if let receipt, let data = Data(base64Encoded: receipt.dataBase64) {
                if receipt.contentType == "text/plain" {
                    ScrollView {
                        Text(String(decoding: data, as: UTF8.self))
                            .monospaced().padding().frame(maxWidth: .infinity, alignment: .leading)
                    }
                } else if let image = UIImage(data: data) {
                    ZoomableImage(image: image, label: String(localized: "Uploaded receipt")).ignoresSafeArea()
                }
            } else if failed {
                ContentUnavailableView("The receipt could not be loaded", systemImage: "doc")
            } else {
                ProgressView("Loading…")
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(Theme.canvas)
        .navigationTitle("Receipt")
        .navigationBarTitleDisplayMode(.inline)
        .task {
            receipt = await model.load(.loadReceiptImage(groupId: groupId, receiptId: receiptId))
            failed = receipt == nil
        }
    }
}

/// An image as wide as the screen, to pinch or double-tap closer.
private struct ZoomableImage: UIViewRepresentable {
    let image: UIImage
    let label: String

    func makeUIView(context _: Context) -> ZoomView { ZoomView(image: image, label: label) }
    func updateUIView(_: ZoomView, context _: Context) {}
}

final class ZoomView: UIScrollView, UIScrollViewDelegate {
    private static let closest: CGFloat = 6
    private let picture: UIImageView
    /// The width the zoom limits were last worked out for.
    private var fittedWidth: CGFloat = 0

    init(image: UIImage, label: String) {
        picture = UIImageView(image: image)
        super.init(frame: .zero)
        picture.isAccessibilityElement = true
        picture.accessibilityLabel = label
        addSubview(picture)
        contentSize = image.size
        contentInsetAdjustmentBehavior = .always
        delegate = self
        let tap = UITapGestureRecognizer(target: self, action: #selector(doubleTapped))
        tap.numberOfTapsRequired = 2
        addGestureRecognizer(tap)
    }

    @available(*, unavailable)
    required init?(coder _: NSCoder) { fatalError() }

    override func layoutSubviews() {
        super.layoutSubviews()
        let visible = bounds.inset(by: adjustedContentInset).size
        guard visible.width > 0, let width = picture.image?.size.width, width > 0 else { return }
        if visible.width != fittedWidth {
            // Rotating keeps the image fitted, unless it had been zoomed.
            let wasFitted = fittedWidth == 0 || zoomScale <= minimumZoomScale
            let fit = visible.width / width
            fittedWidth = visible.width
            minimumZoomScale = fit
            maximumZoomScale = fit * Self.closest
            zoomScale = wasFitted ? fit : min(max(zoomScale, fit), maximumZoomScale)
        }
        picture.frame.origin.y = max(0, (visible.height - picture.frame.height) / 2)
    }

    func viewForZooming(in _: UIScrollView) -> UIView? { picture }

    @objc private func doubleTapped(_ tap: UITapGestureRecognizer) {
        if zoomScale > minimumZoomScale {
            setZoomScale(minimumZoomScale, animated: true)
        } else {
            let point = tap.location(in: picture)
            let size = CGSize(
                width: bounds.width / (minimumZoomScale * 3), height: bounds.height / (minimumZoomScale * 3))
            let corner = CGPoint(x: point.x - size.width / 2, y: point.y - size.height / 2)
            zoom(to: CGRect(origin: corner, size: size), animated: true)
        }
    }
}

/// Assigns line items to people and applies the split that makes.
private struct ItemizeView: View {
    let entry: LedgerEntry
    let group: Group
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    @State private var form: ReceiptForm
    /// The form as it opened, to tell what has been entered since.
    @State private var opened: ReceiptForm
    @State private var newName = ""
    @State private var newPrice = ""
    @State private var isSaving = false

    init(entry: LedgerEntry, group: Group) {
        self.entry = entry
        self.group = group
        let form = ReceiptForm(entry: entry, members: group.members)
        _form = State(initialValue: form)
        _opened = State(initialValue: form)
    }

    var body: some View {
        let result = form.result()
        CardForm {
            ForEach($form.items) { $item in
                Section {
                    LabeledContent(item.name, value: Money.format(item.totalMinor, entry.currency))
                    let everyone = Set(group.members.map(\.userId))
                    Toggle("Everyone", isOn: Binding(
                        get: { item.assignedTo.isSuperset(of: everyone) },
                        set: { item.assignedTo = $0 ? everyone : [] }))
                    ForEach(group.members) { member in
                        Toggle(member.name, isOn: $item.assignedTo.contains(member.userId))
                    }
                    ActionButton("Remove item", role: .destructive) {
                        form.items.removeAll { $0.id == item.id }
                    }
                }
            }
            Section {
                TextField("Item name", text: $newName)
                AmountField(label: "Item price", text: $newPrice, exponent: form.exponent)
                ActionButton("Add item") {
                    if form.add(name: newName, price: newPrice) { (newName, newPrice) = ("", "") }
                }
                .disabled(
                    newName.trimmingCharacters(in: .whitespaces).isEmpty || newPrice.isEmpty
                        || Money.parseOrZero(newPrice, exponent: form.exponent) == nil)
            } header: {
                Text("Add item").textCase(nil)
            }
            Section {
                AmountField(label: "Tax (\(entry.currency))", text: $form.tax, exponent: form.exponent)
                AmountField(label: "Tip (\(entry.currency))", text: $form.tip, exponent: form.exponent)
                AmountField(
                    label: "Discount (\(entry.currency))", text: $form.discount, exponent: form.exponent)
            }
            Section {
                switch result {
                case .failure(let problem): Text(problem.message).foregroundStyle(Theme.error)
                case .success(let split):
                    LabeledContent(
                        "Items total", value: Money.format(split.totalMinor, entry.currency))
                    ForEach(group.members.filter { split.shares[$0.userId] != nil }) { member in
                        LabeledContent(
                            member.name,
                            value: Money.format(split.shares[member.userId] ?? 0, entry.baseCurrency))
                    }
                }
            } footer: {
                if case .success(let split) = result, split.totalMinor != entry.amountMinor {
                    let (old, new) = (entry.amountMinor, split.totalMinor)
                    Text(
                        "Updates expense total from \(Money.format(old, entry.currency)) to \(Money.format(new, entry.currency))."
                    )
                }
            }
        }
        .monospacedDigit()
        .ledgerBackground()
        .navigationTitle("Split by item")
        .navigationBarTitleDisplayMode(.inline)
        // Going back, by the button or a swipe, would lose the items without asking.
        .navigationBarBackButtonHidden()
        .cancellable(
            isEdited: form.hasEdits(since: opened) || !newName.isEmpty || !newPrice.isEmpty,
            isBusy: isSaving)
        .toolbar {
            ToolbarItem(placement: .confirmationAction) {
                ProminentButton("Apply") {
                    guard case .success(let split) = result else { return }
                    $isSaving.during {
                        if await model.change(.applyReceiptSplit(split.split)) { dismiss() }
                    }
                }
                .disabled(isSaving || (try? result.get()) == nil)
            }
        }
    }
}
