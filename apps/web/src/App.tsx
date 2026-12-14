import './i18n';
import { AxiosSseWorkshopTransport, type WorkshopTransport } from './api/transport';
import { AtelierPage } from './atelier/AtelierPage';
import { ArtisansModal } from './components/ArtisansModal';
import { BlueprintsModal } from './components/BlueprintsModal';
import { SchedulesModal } from './components/SchedulesModal';
import { ArtisanStreamDrawer } from './components/ArtisanStreamDrawer';
import { ReviewQueueDrawer } from './components/ReviewQueueDrawer';
import { TelemetryModal } from './components/TelemetryModal';
import { WebhooksModal } from './components/WebhooksModal';
import { TourProvider } from './tour/TourProvider';
import { WorkshopTourDialog } from './tour/WorkshopTourDialog';
import { WorkshopTourOverlay } from './tour/WorkshopTourOverlay';
import { CreateProjectModal } from './workspace/CreateProjectModal';
import { CreateTaskModal } from './workspace/CreateTaskModal';
import { ProjectSettingsModal } from './workspace/ProjectSettingsModal';
import { TaskInspectorModal } from './workspace/TaskInspectorModal';
import { TasksPage } from './workspace/TasksPage';
import { usePathnameRoute, type KoboRoute } from './workspace/usePathnameRoute';
import { useWorkshop, type WorkspaceView } from './workspace/WorkshopContext';
import { WorkshopProvider } from './workspace/WorkshopProvider';
import { WorkspaceHeader } from './workspace/WorkspaceHeader';
import { ActiveWorkspaceView, WorkspaceErrorBanner } from './workspace/WorkspaceViews';

export type { WorkspaceView, KoboRoute };

const defaultTransport = new AxiosSseWorkshopTransport();

interface AppProps {
  transport?: WorkshopTransport;
  initialView?: WorkspaceView;
  initialPath?: KoboRoute;
}

function WorkshopOverlays() {
  const { state, actions } = useWorkshop();

  return (
    <>
      <CreateTaskModal />
      <CreateProjectModal />
      <TaskInspectorModal />
      <ProjectSettingsModal />
      <BlueprintsModal />
      <SchedulesModal />
      <ReviewQueueDrawer />
      <ArtisanStreamDrawer />
      <WebhooksModal
        open={state.activeModal === 'webhooks'}
        project={state.activeProject}
        onClose={actions.closeModal}
        onAddWebhook={actions.addWebhook}
        onDeleteWebhook={actions.deleteWebhook}
      />
      <ArtisansModal
        open={state.activeModal === 'artisans'}
        artisans={state.artisans}
        projects={state.projects}
        onClose={actions.closeModal}
        onCreateArtisan={actions.registerArtisan}
        onRotateKey={actions.rotateArtisanKey}
        onRevokeKey={actions.revokeArtisanKey}
        onUpdateArtisan={actions.updateArtisan}
        onSelectTask={actions.openTask}
      />
      <TelemetryModal
        open={state.activeModal === 'telemetry'}
        telemetry={state.telemetry}
        onClose={actions.closeModal}
        onSelectTask={(taskId) => {
          actions.closeModal();
          void actions.openTask(taskId);
        }}
      />
      <WorkshopTourDialog />
      <WorkshopTourOverlay />
    </>
  );
}

export function App({
  transport = defaultTransport,
  initialView = 'split',
  initialPath,
}: AppProps) {
  const { route, navigate } = usePathnameRoute(initialPath);

  return (
    <WorkshopProvider transport={transport} initialView={initialView}>
      <TourProvider currentRoute={route} onNavigate={navigate}>
        {route === '/atelier' ? (
          <AtelierPage onBackToDashboard={() => navigate('/')} onNavigate={navigate} />
        ) : route === '/tasks' ? (
          <TasksPage onNavigate={navigate} />
        ) : (
          <div className="min-h-dvh bg-stone-950 text-stone-100">
            <WorkspaceHeader.Root>
              <WorkspaceHeader.TopBar>
                <WorkspaceHeader.Brand />
                <WorkspaceHeader.PrimaryActions />
              </WorkspaceHeader.TopBar>
              <WorkspaceHeader.Nav currentRoute="/" onNavigate={navigate} />
              <WorkspaceHeader.Controls>
                <WorkspaceHeader.ViewSwitcher />
                <WorkspaceHeader.ProjectSwitcher />
                <WorkspaceHeader.LanguageSwitcher />
                <WorkspaceHeader.ModalTriggers />
              </WorkspaceHeader.Controls>
            </WorkspaceHeader.Root>

            <main className="mx-auto max-w-7xl space-y-4 px-3 pb-24 pt-4 sm:space-y-5 sm:px-6 sm:pt-6 md:pb-6">
              <WorkspaceErrorBanner />
              <ActiveWorkspaceView onOpenAtelier={() => navigate('/atelier')} />
            </main>
          </div>
        )}

        <WorkshopOverlays />
      </TourProvider>
    </WorkshopProvider>
  );
}
