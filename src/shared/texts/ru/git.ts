import type { Texts } from "../index";

export const git: Pick<Texts, "gitPanel"> = {
  gitPanel: {
    findBranch: "Найти ветку",
    here: "На этом компьютере",
    onServer: (name) => `На сервере (${name})`,
    noneFound: "Такой ветки нет",
    newBranch: "Новая ветка…",
    newTitle: "Новая ветка",
    newName: "Имя ветки",
    newFrom: (branch) =>
      `Начнётся с последнего коммита ${branch ? `ветки «${branch}»` : "проекта"}. Незакоммиченные изменения останутся в файлах.`,
    create: "Создать",
    names: { fetch: "Проверить (Fetch)", pull: "Забрать (Pull)", push: "Отправить (Push)" },
    works: {
      switch: "Переход на ветку",
      fetch: "Идёт проверка (Fetch)",
      pull: "Идёт получение (Pull)",
      push: "Идёт отправка (Push)",
    },
    isBusy: "Git ещё занят в этом проекте.",
    fetchHint: "Узнать, что нового на сервере. Файлы не меняются.",
    noUpstreamYet: "На сервере этой ветки ещё нет.",
    fetched: "Сервер ответил",
    pullTitle: "Забрать изменения (Pull)?",
    pulled: (count) => `Получено коммитов: ${count}`,
    nothingPulled: "На сервере ничего нового",
    pushTitle: (place) => `Отправить в ${place}`,
    isNew: "На сервере этой ветки ещё нет. Она появится там после отправки.",
    isBehind: (count) =>
      `На сервере есть коммиты, которых нет здесь: ${count}. Он откажет в отправке. Сначала заберите их (Pull).`,
    nothingToPush: "На сервере уже есть все коммиты этой ветки.",
    commitsToPush: (count) => `Коммитов для отправки: ${count}`,
    andMore: (count) => `И более старых: ${count}`,
    pushed: (place) => `Отправлено в ${place}`,
  },
};
