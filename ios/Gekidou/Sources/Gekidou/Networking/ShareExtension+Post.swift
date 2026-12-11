//
//  File.swift
//
//
//  Created by Elias Nahum on 26-06-22.
//

import Foundation
import os.log

private struct CreatedPost: Decodable {
    let createAt: Int64

    enum CodingKeys: String, CodingKey {
        case createAt = "create_at"
    }
}

extension ShareExtension {
    public func uploadFiles(serverUrl: String, channelId: String, message: String,
                            files: [String], completionHandler: @escaping () -> Void) -> String? {
        let id = "mattermost-share-upload-\(UUID().uuidString)"

        createUploadSessionData(
            id: id, serverUrl: serverUrl,
            channelId: channelId, message: message,
            files: files
        )

        guard let credentials = try? Keychain.default.getCredentials(for: serverUrl),
              let token = credentials.token else {return "Could not retrieve the session token from the KeyChain"}

        if !files.isEmpty {
            createBackroundSession(id: id)
            os_log(
                OSLogType.default,
                "Mattermost BackgroundSession: uploading %{public}@ files for identifier=%{public}@",
                String(files.count),
                id
            )
            for file in files {
                if let fileUrl = URL(string: file),
                    fileUrl.isFileURL {
                    let filename = fileUrl.lastPathComponent
                    let safeFilename = filename.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed)
                    if let safeFilename = safeFilename,
                        let url = URL(string: "\(serverUrl)/api/v4/files?channel_id=\(channelId)&filename=\(safeFilename)") {
                        var uploadRequest = URLRequest(url: url)
                        uploadRequest.httpMethod = "POST"
                        uploadRequest.addValue("Bearer \(token)", forHTTPHeaderField: "Authorization")

                        if let sessionAttributesHeader = SessionAttributesOutboundHeader.getOutboundHeader(serverUrl) {
                            uploadRequest.addValue(sessionAttributesHeader, forHTTPHeaderField: SessionAttributesOutboundHeader.headerName)
                        }

                        if let preauthSecret = credentials.preauthSecret {
                            uploadRequest.addValue(preauthSecret, forHTTPHeaderField: GekidouConstants.HEADER_X_MATTERMOST_PREAUTH_SECRET)
                        }

                        if let task = backgroundSession?.uploadTask(with: uploadRequest, fromFile: fileUrl) {
                            os_log(
                                OSLogType.default,
                                "Mattermost BackgroundSession: Start uploading file %{public}@ for identifier=%{public}@",
                                filename,
                                id
                            )

                            task.resume()
                        } else {
                            os_log(
                                OSLogType.default,
                                "Mattermost BackgroundSession: Task not created to upload file %{public}@ for identifier=%{public}@",
                                filename,
                                id
                            )
                        }
                    } else {
                        os_log(
                            OSLogType.default,
                            "Mattermost BackgroundSession: The file %{public}@ for identifier=%{public}@ could not be processed for upload",
                            filename,
                            id
                        )
                        return "The file \(filename) could not be processed for upload"
                    }
                } else {
                    os_log(
                        OSLogType.default,
                        "Mattermost BackgroundSession: File %{public}@ for identifier=%{public}@ not found or is not a valid URL",
                        file,
                        id
                    )
                    return "File not found \(file)"
                }
            }
            completionHandler()
        } else if !message.isEmpty {
            os_log(
                OSLogType.default,
                "Mattermost BackgroundSession: posting message for identifier=%{public}@ without files",
                id
            )
            self.postMessageForSession(withId: id, completionHandler: completionHandler)
        }

        return nil
    }

    func postMessageForSession(withId id: String, completionHandler: (() -> Void)? = nil) {
        guard let data = getUploadSessionData(id: id)
        else {
            os_log(
                OSLogType.default,
                "Mattermost BackgroundSession: postMessageForSession fail to get data for identifier=%{public}@",
                id
            )
            return
        }

        self.removeUploadSessionData(id: id)
        self.deleteUploadedFiles(files: data.files)

        if let serverUrl = data.serverUrl,
            let channelId = data.channelId {
            Network.default.createPost(
                serverUrl: serverUrl,
                channelId: channelId,
                message: data.message,
                fileIds: data.fileIds,
                completionHandler: {data, response, error in
                    if let err = error {
                        os_log(
                            "Mattermost BackgroundSession: error to create post for session identifier=%{public}@ -- %{public}@",
                            log: .default,
                            type: .error,
                            id,
                            err.localizedDescription
                        )
                    } else if let response = response as? HTTPURLResponse, (200..<300).contains(response.statusCode),
                              let data = data, let post = try? JSONDecoder().decode(CreatedPost.self, from: data) {
                        Database.default.updateLastViewedAt(serverUrl, channelId: channelId, timestamp: post.createAt)
                    }

                    if let handler = completionHandler {
                        os_log(
                            OSLogType.default,
                            "Mattermost BackgroundSession: postMessageForSession without files call completionHandler for identifier=%{public}@",
                            id
                        )
                        handler()
                    }
                })
        }
    }
}
