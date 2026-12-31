import { isHost } from "@shared/env";
import { folderIn, isFolderName, usualPlace } from "@shared/new-project";
import { t } from "@shared/texts";
import type { EnvId } from "@shared/types";
import { type FormEvent, useEffect, useId, useState } from "react";
import { envName } from "../accounts";
import { useEnvs } from "../envs";
import { envOfServer, useOnlineServers } from "../machines";
import { bridge, showError, useView } from "../state";
import { Modal } from "./Dialogs";
import { FolderDialog } from "./FolderDialog";

type Places = Partial<Record<EnvId, string>>;

/** The folder for a new project in each system: what the user has written, the usual one, or the home folder. */
function usePlace(env: EnvId): [place: string, change: (place: string) => void] {
  const app = useView((view) => view.app);
  const [written, setWritten] = useState<Places>({});
  const [homes, setHomes] = useState<Places>({});
  const usual = app ? usualPlace(env, app) : undefined;
  const known = written[env] ?? usual ?? homes[env];
  const isUnknown = known === undefined;
  useEffect(() => {
    if (!isUnknown) return;
    bridge
      .invoke("listEnvDirs", env, "")
      .then(({ path }) => setHomes((before) => ({ ...before, [env]: path })), showError);
  }, [env, isUnknown]);
  return [known ?? "", (place) => setWritten((before) => ({ ...before, [env]: place }))];
}

interface PlaceProps {
  place: string;
  onChange(place: string): void;
  onBrowse(): void;
}

function PlaceField({ place, onChange, onBrowse }: PlaceProps) {
  const id = useId();
  return (
    <div className="form__row">
      <label htmlFor={id}>{t().newProject.place}</label>
      <div className="form__line form__line--whole">
        <input
          id={id}
          className="field"
          value={place}
          maxLength={4096}
          spellCheck={false}
          onChange={({ target }) => onChange(target.value)}
        />
        <button type="button" className="button" onClick={onBrowse}>
          {t().newProject.browse}
        </button>
      </div>
    </div>
  );
}

interface Props {
  /** The group the new project comes into. */
  groupId?: string;
  onClose(): void;
}

/** Makes the folder of a new project and opens it. */
export function CreateDialog({ groupId, onClose }: Props) {
  const servers = useOnlineServers().map(({ id }) => envOfServer(id));
  const envs = [...useEnvs(), ...servers];
  const note = useId();
  const [env, setEnv] = useState<EnvId>(bridge.host);
  const [place, setPlace] = usePlace(env);
  const [typedName, setName] = useState("");
  const [git, setGit] = useState(false);
  const [isBusy, setBusy] = useState(false);
  const [isBrowsing, setBrowsing] = useState(false);
  /** The folder that turned out to be there. The offer to add it ends when the user names another one. */
  const [found, setFound] = useState("");

  const name = typedName.trim();
  const isRight = isFolderName(env, name);
  const isWrong = name !== "" && !isRight;
  const folder = isRight && place.trim() ? folderIn(env, place.trim(), name) : "";
  const isThere = folder !== "" && found === `${env} ${folder}`;

  const make = async () => {
    if (isThere) return bridge.invoke("addProject", { env, path: folder, groupId });
    return bridge.invoke("createProject", { env, place: place.trim(), name, git, groupId });
  };
  const save = (event: FormEvent) => {
    event.preventDefault();
    if (!folder || isBusy) return;
    setBusy(true);
    make()
      .then((project) => (project ? onClose() : setFound(`${env} ${folder}`)), showError)
      .finally(() => setBusy(false));
  };
  const browse = () => {
    if (!isHost(env)) return setBrowsing(true);
    bridge.invoke("pickFolder").then((path) => path && setPlace(path), showError);
  };

  return (
    <>
      <Modal title={t().newProject.title} onClose={onClose}>
        <form className="form" noValidate onSubmit={save}>
          {envs.length > 1 && (
            <label className="form__row">
              {t().newProject.system}
              <select className="field" value={env} onChange={({ target }) => setEnv(target.value as EnvId)}>
                {envs.map((one) => (
                  <option key={one} value={one}>
                    {envName(one)}
                  </option>
                ))}
              </select>
            </label>
          )}
          <label className="form__row">
            {t().newProject.name}
            <input
              className="field"
              data-first-focus
              required
              maxLength={200}
              value={typedName}
              spellCheck={false}
              aria-invalid={isWrong}
              aria-describedby={note}
              onChange={({ target }) => setName(target.value)}
            />
          </label>
          <PlaceField place={place} onChange={setPlace} onBrowse={browse} />
          <label className="form__check">
            <input type="checkbox" checked={git} disabled={isThere} onChange={({ target }) => setGit(target.checked)} />
            {t().newProject.git}
          </label>
          <p id={note} className={`form__note${isWrong ? " form__note--wrong" : ""}`} role="status">
            {isWrong && t().newProject.wrongName}
            {folder && (isThere ? t().newProject.exists(folder) : t().newProject.path(folder))}
          </p>
          <div className="modal__buttons">
            <button type="button" className="button" onClick={onClose}>
              {t().words.cancel}
            </button>
            <button type="submit" className="button button--main" disabled={!folder || isBusy}>
              {isThere ? t().folder.add : t().newProject.create}
            </button>
          </div>
        </form>
      </Modal>
      {isBrowsing && (
        <FolderDialog
          env={env}
          start={place.trim()}
          action={t().folder.choose}
          onChoose={setPlace}
          onClose={() => setBrowsing(false)}
        />
      )}
    </>
  );
}
