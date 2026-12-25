import * as vscode from 'vscode';
import { ReviewServices } from '../review-services';
import { BinaryLevelPreview } from './binary-level-preview';
import { LevelDocumentProvider } from './level-document-provider';

const VIEW_ID = 'sonara.review.explorerFile';
const WAITING_CONTEXT = 'sonara.review.isExplorerFileWaiting';

const EMPTY_TREE: vscode.TreeDataProvider<never> = {
    getTreeItem: element => element,
    getChildren: () => [],
};

export class ExplorerFileReveal implements vscode.Disposable {
    private readonly subscription: vscode.Disposable;

    constructor(
        reviewView: vscode.TreeView<unknown>,
        private readonly services: ReviewServices,
        private readonly binaryPreview: BinaryLevelPreview,
    ) {
        const explorerView = vscode.window.createTreeView(VIEW_ID, { treeDataProvider: EMPTY_TREE });
        this.subscription = vscode.Disposable.from(
            explorerView,
            reviewView.onDidChangeVisibility(event => this.setWaiting(!event.visible && this.shownFile() !== null)),
            explorerView.onDidChangeVisibility(event => {
                if (event.visible) {
                    void this.reveal();
                }
            }),
        );
    }

    dispose(): void {
        this.setWaiting(false);
        this.subscription.dispose();
    }

    private setWaiting(isWaiting: boolean): void {
        void vscode.commands.executeCommand('setContext', WAITING_CONTEXT, isWaiting);
    }

    private async reveal(): Promise<void> {
        this.setWaiting(false);
        const file = this.shownFile();
        if (file && await this.isOnDisk(file)) {
            await vscode.commands.executeCommand('revealInExplorer', file);
        }
    }

    private async isOnDisk(file: vscode.Uri): Promise<boolean> {
        try {
            await vscode.workspace.fs.stat(file);
            return true;
        } catch {
            return false;
        }
    }

    private shownFile(): vscode.Uri | null {
        const input = vscode.window.tabGroups.activeTabGroup.activeTab?.input;
        if (input instanceof vscode.TabInputWebview) {
            return this.binaryPreview.fileIn(input);
        }
        const uri = input instanceof vscode.TabInputTextDiff ? input.modified : input instanceof vscode.TabInputText ? input.uri : null;
        const address = uri ? LevelDocumentProvider.parse(uri) : null;
        const service = address ? this.services.get(address.project) : undefined;
        return address && service?.isActive() ? vscode.Uri.file(service.absolutePath(address.repoPath)) : null;
    }
}
