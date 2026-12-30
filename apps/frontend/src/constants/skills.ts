export type SkillIconKey = 'upgrade_memory' | 'summarize' | 'review';

export interface SkillDefinition {
  id: SkillIconKey;
  name: string;
  description: string;
  icon: SkillIconKey;
  enabled: boolean;
}

export const BUILTIN_SKILLS: SkillDefinition[] = [
  {
    id: 'upgrade_memory',
    name: 'upgrade_memory',
    description: 'Automatycznie analizuje konwersacje i aktualizuje wspólną Agent Memory wszystkich botów',
    icon: 'upgrade_memory',
    enabled: true,
  },
  {
    id: 'summarize',
    name: 'summarize',
    description: 'Tworzy faktograficzne podsumowanie (krótkie/szczegółowe, długie treści i wiele źródeł) bez wymyślania faktów',
    icon: 'summarize',
    enabled: true,
  },
  {
    id: 'review',
    name: 'review',
    description: 'Przeprowadza oparty na dowodach przegląd kodu, struktury, dokumentów i bezpieczeństwa (raport 7 sekcji)',
    icon: 'review',
    enabled: true,
  },
];
