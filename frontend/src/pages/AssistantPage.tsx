import { AssistantPanel } from '../components/AssistantPanel';
import { PageHeader } from '../components/ui';
import { useRoute } from '../router';
import { T } from '../i18n';

export function AssistantPage() {
  const { params } = useRoute();
  const context = { alert_key: params.get('key'), project_id: params.get('project') };
  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        title={T.common.assistant}
        description={T.assistant.pageDesc}
      />
      <div className="mx-auto w-full max-w-3xl rounded-[var(--radius-xl)] border border-line bg-surface px-4 pt-4 shadow-sm md:px-6 md:pt-6">
        <AssistantPanel context={context} />
      </div>
    </div>
  );
}
