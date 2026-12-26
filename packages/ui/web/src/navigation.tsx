import { useId, useLayoutEffect, useRef, useState, type ButtonHTMLAttributes, type HTMLAttributes, type ReactNode } from 'react';
import { nextEnabledIndex } from '@peers-touch/ui-semantics';
import { Button, Link } from './actions';
import { Icon } from './icon';

export interface TabItem { id: string; label: ReactNode; content: ReactNode; disabled?: boolean; keepMounted?: boolean }
export interface TabsProps extends HTMLAttributes<HTMLDivElement> {
  items: readonly TabItem[]; value?: string; defaultValue?: string; onValueChange?: (value: string) => void;
  /** App-owned class merged onto each rendered tab panel (layout). */
  panelClassName?: string;
  /** Related actions sit beside the tabs, outside keyboard tab navigation. */
  extra?: ReactNode;
  /** Accessible name of the tab list, rather than of its surrounding layout. */
  tabListLabel?: string;
}
export function Tabs({ items, value: supplied, defaultValue, onValueChange, className = '', panelClassName = '', extra, tabListLabel, ...props }: TabsProps) {
  const [local, setLocal] = useState(defaultValue ?? items[0]?.id), value = supplied ?? local;
  const [visited, setVisited] = useState(() => new Set([supplied ?? defaultValue ?? items[0]?.id]));
  const list = useRef<HTMLDivElement>(null), id = useId();
  const select = (next: string) => { setVisited(old=>new Set([...old,next])); setLocal(next); onValueChange?.(next); };
  return <div {...props} className={`pt-tabs ${className}`}>
    <div className="pt-tab-header" data-actions={extra != null || undefined}>
    <div className="pt-tab-list" ref={list} role="tablist" aria-label={tabListLabel} onKeyDown={event => {
      if (!['ArrowRight','ArrowLeft','Home','End'].includes(event.key)) return;
      event.preventDefault();
      const current = items.findIndex(item => item.id === value);
      const next = event.key === 'Home' ? nextEnabledIndex(-1,1,items.length,i=>!!items[i].disabled)
        : event.key === 'End' ? nextEnabledIndex(0,-1,items.length,i=>!!items[i].disabled)
          : nextEnabledIndex(current,event.key === 'ArrowRight' ? 1 : -1,items.length,i=>!!items[i].disabled);
      if (next >= 0) { select(items[next].id); list.current?.querySelectorAll<HTMLButtonElement>('[role=tab]')[next]?.focus(); }
    }}>
      {items.map(item => <button className="pt-tab" key={item.id} type="button" role="tab"
        id={`${id}-tab-${item.id}`} aria-controls={`${id}-panel-${item.id}`}
        aria-selected={value === item.id} tabIndex={value === item.id ? 0 : -1} disabled={item.disabled}
        onClick={() => select(item.id)}>{item.label}</button>)}
    </div>
    {extra != null && <div className="pt-tab-actions">{extra}</div>}
    </div>
    {items.filter(item => value === item.id || item.keepMounted && visited.has(item.id)).map(item => <div key={item.id} className={`pt-tab-panel ${panelClassName}`}
      id={`${id}-panel-${item.id}`} role="tabpanel" aria-labelledby={`${id}-tab-${item.id}`} hidden={value !== item.id}>{item.content}</div>)}
  </div>;
}
export interface AccordionItem { id: string; title: ReactNode; content: ReactNode; keepMounted?: boolean }
export interface AccordionProps extends HTMLAttributes<HTMLDivElement> {
  items: readonly AccordionItem[]; expanded?: readonly string[]; onExpandedChange?: (ids: string[]) => void;
  defaultExpanded?: readonly string[];
}
export function Accordion({ items, expanded, defaultExpanded = [], onExpandedChange, ...props }: AccordionProps) {
  const [local, setLocal] = useState<string[]>([...defaultExpanded]), active = expanded ?? local;
  return <div {...props}>{items.map(item => <Collapsible key={item.id} title={item.title}
    open={active.includes(item.id)} keepMounted={item.keepMounted ?? false}
    onOpenChange={open => {
      const next = open ? [...active.filter(id=>id!==item.id),item.id] : active.filter(id=>id!==item.id);
      if (!expanded) setLocal(next);
      onExpandedChange?.(next);
    }}>{item.content}</Collapsible>)}</div>;
}
export interface CollapsibleProps extends Omit<HTMLAttributes<HTMLDivElement>, 'title'> {
  title: ReactNode;
  open?: boolean;
  defaultOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
  /** Preserve drafts by default; hidden controls leave keyboard navigation. */
  keepMounted?: boolean;
  /** Opt in where a changing panel height needs a reversible transition. */
  motion?: 'height';
  density?: 'compact';
  /** A disclosure within continuous prose; no extra surface or content inset. */
  appearance?: 'inline';
  triggerProps?: Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children' | 'type' | 'aria-expanded' | 'aria-controls'>;
  /** A receipt title can open its subject while the chevron still discloses details. */
  onTitleActivate?: () => void;
}
export function Collapsible({ title, children, open: supplied, defaultOpen = false, onOpenChange,
  keepMounted = true, motion, density, appearance, triggerProps = {}, onTitleActivate, className = '', ...props }: CollapsibleProps) {
  const [local, setLocal] = useState(defaultOpen), open = supplied ?? local;
  const [retained, setRetained] = useState(open);
  const id = useId(), trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const focusedWithin = useRef(false);
  // A conditional panel may already be removed when layout effects run.
  // Retain its focus ownership through that mutation, then return the focus.
  useLayoutEffect(() => {
    if (!open && focusedWithin.current) {
      trigger.current?.focus({ preventScroll: true });
      focusedWithin.current = false;
    }
  }, [open]);
  useLayoutEffect(() => {
    if (!motion || !panel.current) return;
    // Return focus above before disabling the subtree, even during its exit.
    panel.current.inert = !open;
    if (keepMounted) return;
    if (open) {
      if (!retained) setRetained(true);
      return;
    }
    if (!retained) return;
    const transitions = panel.current.getAnimations?.() ?? [];
    if (transitions.length === 0) {
      setRetained(false);
      return;
    }
    let cancelled = false;
    void Promise.allSettled(transitions.map((animation) => animation.finished)).then(() => {
      if (!cancelled) setRetained(false);
    });
    return () => { cancelled = true; };
  }, [keepMounted, motion, open, retained]);
  const { className: triggerClass = '', onClick, ...triggerAttributes } = triggerProps;
  const content = open || keepMounted || (motion && retained) ? children : null;
  return <div {...props} className={`pt-collapsible ${className}`} data-open={open}
    data-disclosure-motion={motion} data-density={density} data-appearance={appearance}>
    <div className="pt-collapsible-heading" data-title-action={Boolean(onTitleActivate) || undefined}>
    <button {...triggerAttributes} ref={trigger} type="button"
      className={`pt-collapsible-trigger ${triggerClass}`}
      id={`${id}-trigger`} aria-expanded={open} aria-controls={`${id}-panel`}
      aria-labelledby={onTitleActivate ? `${id}-title` : triggerAttributes['aria-labelledby']}
      onClick={event => {
        if (triggerAttributes['aria-disabled'] === true || triggerAttributes['aria-disabled'] === 'true') return;
        onClick?.(event);
        if (event.defaultPrevented) return;
        if (supplied === undefined) setLocal(!open);
        onOpenChange?.(!open);
      }}>
      <span className="pt-collapsible-indicator" aria-hidden="true"><Icon iconId="chevron-right" size={14} /></span>
      {!onTitleActivate && <span className="pt-collapsible-label">{title}</span>}
    </button>
    {onTitleActivate && <button id={`${id}-title`} type="button" className="pt-collapsible-title-action"
      disabled={triggerAttributes.disabled} aria-disabled={triggerAttributes['aria-disabled']} title={triggerAttributes.title}
      onClick={() => {
        if (triggerAttributes['aria-disabled'] === true || triggerAttributes['aria-disabled'] === 'true') return;
        onTitleActivate();
      }}>{title}</button>}
    </div>
    {(motion || open || keepMounted) && <div ref={panel} className="pt-collapsible-panel" id={`${id}-panel`}
      aria-labelledby={`${id}-trigger`} aria-hidden={motion && !open ? true : undefined}
      hidden={!motion && !open}
      onFocusCapture={() => { focusedWithin.current = true; }}
      onBlurCapture={event => { focusedWithin.current = event.currentTarget.contains(event.relatedTarget); }}>
      {motion ? <div className="pt-collapsible-clip">{content}</div> : content}
    </div>}
  </div>;
}
export interface BreadcrumbItem { id: string; label: ReactNode; href?: string; onActivate?: () => void }
export function Breadcrumb({ items }: { items: readonly BreadcrumbItem[] }) {
  return <nav aria-label="Breadcrumb"><ol style={{ display:'flex',gap:'var(--pt-space-xs)',listStyle:'none',padding:0 }}>
    {items.map((item,i) => <li key={item.id}>{i>0 && <span aria-hidden="true"> / </span>}
      {i===items.length-1 ? <span aria-current="page">{item.label}</span> : item.href ? <Link href={item.href}>{item.label}</Link>
        : <Button actionId={item.id} emphasis="inline" onActivate={item.onActivate}>{item.label}</Button>}</li>)}
  </ol></nav>;
}
export interface StepItem { id: string; title: ReactNode; description?: ReactNode; state: 'pending' | 'current' | 'completed' | 'failed' }
export function Steps({ items }: { items: readonly StepItem[] }) {
  return <ol style={{ display:'flex',gap:'var(--pt-space-md)',listStyle:'none',padding:0 }}>
    {items.map((item,i) => <li key={item.id} aria-current={item.state==='current' ? 'step' : undefined}>
      <div><span aria-label={item.state}>{item.state==='completed' ? <Icon iconId="check" /> : i+1}</span> {item.title}</div>
      {item.description && <div className="pt-list-description">{item.description}</div>}</li>)}
  </ol>;
}
export interface NavItem { id: string; label: ReactNode; icon?: ReactNode; onActivate: () => void; disabled?: boolean }
export interface SideNavProps extends HTMLAttributes<HTMLElement> {
  items: readonly NavItem[]; value?: string; header?: ReactNode; footer?: ReactNode;
}
export function SideNav({ items, value, header, footer, children, style, ...props }: SideNavProps) {
  return <nav {...props} style={{ display:'flex',flexDirection:'column',gap:'var(--pt-space-xs)',...style }}>
    {header}{items.map(item => <Button key={item.id} actionId={item.id} emphasis="quiet" aria-current={value===item.id ? 'page' : undefined}
      availability={item.disabled ? {kind:'disabled',reason:'Unavailable'} : undefined} leading={item.icon} onActivate={item.onActivate}>{item.label}</Button>)}{children}{footer}
  </nav>;
}
export interface TreeNode {
  id: string;
  label: ReactNode;
  children?: readonly TreeNode[];
  /** A branch whose children may not be loaded yet. */
  expandable?: boolean;
  disabled?: boolean;
  /** Optional leading glyph (folder/file type icon etc.). */
  icon?: ReactNode;
  /** Optional trailing content (count, status badge etc.). */
  trailing?: ReactNode;
}
export interface TreeProps extends Omit<HTMLAttributes<HTMLDivElement>, 'onSelect'> {
  nodes: readonly TreeNode[];
  selectedId?: string;
  onSelect?: (id: string) => void;
  label: string;
  /** Controlled expansion ids. */
  expanded?: readonly string[];
  defaultExpanded?: readonly string[];
  /** Toggle a branch on click, Enter or Space instead of selecting it. */
  expandOnActivate?: boolean;
  onExpandedChange?: (ids: string[], changedId: string) => void;
}
const isTreeBranch = (node: TreeNode) => Boolean(node.expandable || node.children?.length);

export function Tree({ nodes, selectedId, onSelect, label, expanded: controlledExpanded, defaultExpanded, expandOnActivate, onExpandedChange, className = '', ...props }: TreeProps) {
  const [internalExpanded, setInternalExpanded] = useState<Set<string>>(() => new Set(defaultExpanded ?? []));
  const [active, setActive] = useState<string>();
  const expanded = controlledExpanded ? new Set(controlledExpanded) : internalExpanded;
  const toggleExpanded = (id: string) => {
    const next = new Set(expanded);
    if (next.has(id)) next.delete(id); else next.add(id);
    if (!controlledExpanded) setInternalExpanded(next);
    onExpandedChange?.([...next], id);
  };
  const activate = (node: TreeNode) => {
    if (node.disabled) return;
    if (expandOnActivate && isTreeBranch(node)) toggleExpanded(node.id);
    else onSelect?.(node.id);
  };
  const root = useRef<HTMLDivElement>(null), visible: {node:TreeNode;parent?:string}[] = [];
  const collect = (items:readonly TreeNode[],parent?:string) => { for(const node of items) { visible.push({node,parent}); if(expanded.has(node.id)) collect(node.children??[],node.id); } };
  collect(nodes);
  const enabled = visible.filter(({ node }) => !node.disabled);
  const tabStop = enabled.find(({ node }) => node.id === active)?.node.id ?? enabled[0]?.node.id;
  const focus = (id:string) => { [...(root.current?.querySelectorAll<HTMLElement>('[role=treeitem]')??[])].find(n=>n.dataset.nodeId===id)?.focus(); };
  const render = (items:readonly TreeNode[],level:number):ReactNode => items.map(node => <div key={node.id}>
    <div role="treeitem" tabIndex={tabStop===node.id ? 0 : -1} data-node-id={node.id} aria-level={level}
      className="pt-tree__row"
      aria-selected={selectedId===node.id} aria-expanded={isTreeBranch(node) ? expanded.has(node.id) : undefined}
      aria-disabled={node.disabled || undefined}
      onFocus={() => { if (!node.disabled) setActive(node.id); }}
      onClick={() => { if (!node.disabled) setActive(node.id); activate(node); }}
      onKeyDown={event => {
        const index=visible.findIndex(v=>v.node.id===node.id);
        if(event.key==='ArrowDown'||event.key==='ArrowUp') {
          event.preventDefault(); const next=nextEnabledIndex(index,event.key==='ArrowDown'?1:-1,visible.length,i=>!!visible[i].node.disabled);
          if(next>=0) focus(visible[next].node.id);
        } else if(event.key==='ArrowRight' && isTreeBranch(node) && !node.disabled) {
          event.preventDefault();
          if (!expanded.has(node.id)) toggleExpanded(node.id);
          else {
            const child = node.children?.find(item => !item.disabled);
            if (child) focus(child.id);
          }
        } else if(event.key==='ArrowLeft') {
          event.preventDefault(); if(expanded.has(node.id) && !node.disabled) toggleExpanded(node.id);
          else if(visible[index].parent) focus(visible[index].parent!);
        } else if(event.key==='Enter'||event.key===' ') { event.preventDefault(); activate(node); }
      }}>
      <span className="pt-tree__chevron" aria-hidden="true">{isTreeBranch(node)
        ? <Icon iconId={expanded.has(node.id)?'chevron-down':'chevron-right'} size={14}/> : null}</span>
      {node.icon ? <span className="pt-tree__icon">{node.icon}</span> : null}
      <span className="pt-tree__label">{node.label}</span>
      {node.trailing ? <span className="pt-tree__trailing">{node.trailing}</span> : null}
    </div>
    {expanded.has(node.id)&&node.children?.length ? <div role="group" className="pt-tree__group">{render(node.children,level+1)}</div> : null}
  </div>);
  return <div ref={root} role="tree" aria-label={label} className={`pt-tree ${className}`} {...props}>{render(nodes,1)}</div>;
}
