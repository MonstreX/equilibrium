import { GROUP_ICONS, type GroupIconId, type ProjectGroup } from "@shared/groups";
import { t } from "@shared/texts";
import type { Project } from "@shared/types";
import { type FormEvent, useState } from "react";
import { GroupIcon } from "../icons/GroupIcon";
import { send, useView } from "../state";
import { Modal } from "./Dialogs";
import { ProjectIcon } from "./ProjectIcon";

/** Of a new group, one after the other. */
const COLORS = ["#5b8def", "#5fae7b", "#d9776b", "#c79a4b", "#a07bd6", "#4fa9b5", "#cf6f9f", "#7f8a9b"];

interface IconsProps {
  chosen: GroupIconId;
  color: string;
  onChoose(icon: GroupIconId): void;
}

function Icons({ chosen, color, onChoose }: IconsProps) {
  return (
    <fieldset className="form__group">
      <legend>{t().group.icon}</legend>
      <div className="icon-choice">
        {GROUP_ICONS.map((icon) => (
          <label key={icon} className="icon-choice__item" title={t().group.icons[icon]}>
            <input
              type="radio"
              className="icon-choice__field"
              name="group-icon"
              aria-label={t().group.icons[icon]}
              checked={icon === chosen}
              onChange={() => onChoose(icon)}
            />
            <GroupIcon icon={icon} color={color} />
          </label>
        ))}
      </div>
    </fieldset>
  );
}

interface MembersProps {
  group: ProjectGroup | undefined;
  chosen: string[];
  onChange(ids: string[]): void;
}

/** All projects; one that is in another group says so, as it would leave that one. */
function Members({ group, chosen, onChange }: MembersProps) {
  const app = useView((view) => view.app);
  if (!app?.projects.length) return null;
  const otherOf = ({ groupId }: Project) => app.groups.find(({ id }) => id === groupId && id !== group?.id);
  return (
    <fieldset className="form__group">
      <legend>{t().project.list}</legend>
      <div className="group-members">
        {app.projects.map((project) => {
          const other = otherOf(project);
          return (
            <label key={project.id} className="form__check" title={project.path}>
              <input
                type="checkbox"
                checked={chosen.includes(project.id)}
                onChange={({ target }) =>
                  onChange(target.checked ? [...chosen, project.id] : chosen.filter((id) => id !== project.id))
                }
              />
              <ProjectIcon project={project} />
              <span className="group-members__name">{project.name}</span>
              {(other || project.inactive) && (
                <span className="group-members__other">
                  {[project.inactive && t().project.inactive, other && t().group.inGroup(other.name)]
                    .filter(Boolean)
                    .join(", ")}
                </span>
              )}
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}

interface Props {
  /** None: a new one. */
  group?: ProjectGroup;
  /** Projects a new group begins with. */
  first?: string[];
  onClose(): void;
}

export function GroupDialog({ group, first = [], onClose }: Props) {
  const app = useView((view) => view.app);
  const members = app?.projects.filter(({ groupId }) => group && groupId === group.id).map(({ id }) => id);
  const [name, setName] = useState(group?.name ?? "");
  const [icon, setIcon] = useState<GroupIconId>(group?.icon ?? "folder");
  const [color, setColor] = useState(group?.color ?? COLORS[(app?.groups.length ?? 0) % COLORS.length]);
  const [chosen, setChosen] = useState(group ? (members ?? []) : first);
  const save = (event: FormEvent) => {
    event.preventDefault();
    const input = { name: name.trim(), icon, color, projectIds: chosen };
    if (group) send("updateGroup", group.id, input);
    else send("addGroup", input);
    onClose();
  };
  return (
    <Modal title={group ? t().group.title : t().group.newTitle} onClose={onClose}>
      <form className="form" noValidate onSubmit={save}>
        <label className="form__row">
          {t().project.name}
          <input
            className="field"
            data-first-focus
            required
            maxLength={60}
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        </label>
        <Icons chosen={icon} color={color} onChoose={setIcon} />
        <label className="form__row">
          {t().group.color}
          <input type="color" value={color} onChange={(event) => setColor(event.target.value)} />
        </label>
        <Members group={group} chosen={chosen} onChange={setChosen} />
        <div className="modal__buttons">
          <button type="button" className="button" onClick={onClose}>
            {t().words.cancel}
          </button>
          <button type="submit" className="button button--main" disabled={!name.trim()}>
            {group ? t().words.save : t().group.create}
          </button>
        </div>
      </form>
    </Modal>
  );
}
