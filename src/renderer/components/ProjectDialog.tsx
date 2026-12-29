import { t } from "@shared/texts";
import type { Project } from "@shared/types";
import { type FormEvent, useState } from "react";
import { send, showError } from "../state";
import { Modal } from "./Dialogs";
import { FileButton } from "./FileButton";
import { IconButton } from "./IconButton";
import { ProjectIcon } from "./ProjectIcon";

const MAX_ICON = 256 * 1024;

function readImage(file: File): Promise<string> {
  if (file.size > MAX_ICON) return Promise.reject(new Error(t().project.pictureTooLarge));
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

export function ProjectDialog({ project, onClose }: { project: Project; onClose(): void }) {
  const [name, setName] = useState(project.name);
  const [color, setColor] = useState(project.color);
  const [icon, setIcon] = useState(project.icon ?? "");
  const [sites, setSites] = useState(project.allowedSites);
  const save = (event: FormEvent) => {
    event.preventDefault();
    send("updateProject", project.id, { name: name.trim(), color, icon, allowedSites: sites });
    onClose();
  };
  return (
    <Modal title={t().project.looksTitle} onClose={onClose}>
      <form className="form" noValidate onSubmit={save}>
        <label className="form__row">
          {t().project.name}
          <input
            className="field"
            required
            maxLength={200}
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        </label>
        <div className="form__row">
          {t().project.picture}
          <FileButton
            text={t().project.choosePicture}
            label={t().project.pictureFile}
            accept="image/png,image/svg+xml,image/x-icon,image/jpeg,image/webp"
            onFile={(file) => readImage(file).then(setIcon, showError)}
          />
        </div>
        <label className="form__row">
          {t().project.color}
          <input type="color" value={color} onChange={(event) => setColor(event.target.value)} />
        </label>
        <div className="form__row">
          <ProjectIcon project={{ name, color, icon }} />
          {icon && (
            <button type="button" className="button" onClick={() => setIcon("")}>
              {t().project.removePicture}
            </button>
          )}
        </div>
        {project.allowedSites.length > 0 && (
          <fieldset className="form__group">
            <legend>{t().browser.allowed}</legend>
            <ul>
              {sites.map((site) => (
                <li key={site} className="form__line">
                  <span className="form__site">{site}</span>
                  <IconButton
                    icon="close"
                    label={t().browser.disallow(site)}
                    onClick={() => setSites(sites.filter((other) => other !== site))}
                  />
                </li>
              ))}
            </ul>
          </fieldset>
        )}
        <div className="modal__buttons">
          <button type="button" className="button" onClick={onClose}>
            {t().words.cancel}
          </button>
          <button type="submit" className="button button--main" disabled={!name.trim()}>
            {t().words.save}
          </button>
        </div>
      </form>
    </Modal>
  );
}
