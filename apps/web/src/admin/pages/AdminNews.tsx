import NewsManager from './news/NewsManager';
import NewsPipelinePage from './news/NewsPipelinePage';
import AdminNewsLegacySetup from './AdminNewsLegacySetup';

/**
 * Новости: сверху — обычный сценарий (написать, фото, SEO, опубликовать, снять).
 * Импорт из Telegram, рерайт нейросетью и RSS — служебные инструменты, свёрнуты в «Дополнительно».
 */
export default function AdminNews() {
  return (
    <>
      <NewsManager />
      <details className="mx-4 md:mx-6 mb-8 border rounded-2xl bg-muted/20">
        <summary className="cursor-pointer px-5 py-4 font-medium text-sm text-muted-foreground hover:text-foreground">
          Дополнительно: импорт из Telegram-каналов и переписывание нейросетью
        </summary>
        <div className="border-t">
          <NewsPipelinePage />
        </div>
      </details>
      <AdminNewsLegacySetup />
    </>
  );
}
