/**
 * splaytree v3.2.4
 * Fast Splay tree for Node and browser
 *
 * @author Alexander Milevski <alex@milevski.co>
 * @license MIT
 * @preserve
 */

//#region src/node.ts
var e = class {
	constructor(e, t) {
		this.next = null, this.key = e, this.data = t, this.left = null, this.right = null;
	}
};
//#endregion
//#region src/index.ts
function t(e, t) {
	return e > t ? 1 : e < t ? -1 : 0;
}
function n(t, n, r) {
	let i = new e(null, null), a = i, o = i;
	for (;;) {
		let e = r(t, n.key);
		if (e < 0) {
			if (n.left === null) break;
			if (r(t, n.left.key) < 0) {
				let e = n.left;
				if (n.left = e.right, e.right = n, n = e, n.left === null) break;
			}
			o.left = n, o = n, n = n.left;
		} else if (e > 0) {
			if (n.right === null) break;
			if (r(t, n.right.key) > 0) {
				let e = n.right;
				if (n.right = e.left, e.left = n, n = e, n.right === null) break;
			}
			a.right = n, a = n, n = n.right;
		} else break;
	}
	return a.right = n.left, o.left = n.right, n.left = i.right, n.right = i.left, n;
}
function r(t, r, i, a) {
	let o = new e(t, r);
	if (i === null) return o.left = o.right = null, o;
	i = n(t, i, a);
	let s = a(t, i.key);
	return s < 0 ? (o.left = i.left, o.right = i, i.left = null) : s >= 0 && (o.right = i.right, o.left = i, i.right = null), o;
}
function i(e, t, r) {
	let i = null, a = null;
	if (t) {
		t = n(e, t, r);
		let o = r(t.key, e);
		o === 0 ? (i = t.left, a = t.right) : o < 0 ? (a = t.right, t.right = null, i = t) : (i = t.left, t.left = null, a = t);
	}
	return {
		left: i,
		right: a
	};
}
function a(e, t, r) {
	return t === null ? e : e === null ? t : (t = n(e.key, t, r), t.left = e, t);
}
function o(e, t, n, r, i) {
	if (e) {
		r(`${t}${n ? "└── " : "├── "}${i(e)}\n`);
		let a = t + (n ? "    " : "│   ");
		e.left && o(e.left, a, !1, r, i), e.right && o(e.right, a, !0, r, i);
	}
}
var s = class {
	constructor(e = t) {
		this._root = null, this._size = 0, this._comparator = e;
	}
	insert(e, t) {
		return this._size++, this._root = r(e, t, this._root, this._comparator);
	}
	add(t, r) {
		let i = new e(t, r);
		this._root === null && (i.left = i.right = null, this._size++, this._root = i);
		let a = this._comparator, o = n(t, this._root, a), s = a(t, o.key);
		return s === 0 ? this._root = o : (s < 0 ? (i.left = o.left, i.right = o, o.left = null) : s > 0 && (i.right = o.right, i.left = o, o.right = null), this._size++, this._root = i), this._root;
	}
	remove(e) {
		this._root = this._remove(e, this._root, this._comparator);
	}
	_remove(e, t, r) {
		let i;
		return t === null ? null : (t = n(e, t, r), r(e, t.key) === 0 ? (t.left === null ? i = t.right : (i = n(e, t.left, r), i.right = t.right), this._size--, i) : t);
	}
	pop() {
		let e = this._root;
		if (e) {
			for (; e.left;) e = e.left;
			return this._root = n(e.key, this._root, this._comparator), this._root = this._remove(e.key, this._root, this._comparator), {
				key: e.key,
				data: e.data
			};
		}
		return null;
	}
	findStatic(e) {
		let t = this._root, n = this._comparator;
		for (; t;) {
			let r = n(e, t.key);
			if (r === 0) return t;
			t = r < 0 ? t.left : t.right;
		}
		return null;
	}
	find(e) {
		return this._root && (this._root = n(e, this._root, this._comparator), this._comparator(e, this._root.key) !== 0) ? null : this._root;
	}
	contains(e) {
		let t = this._root, n = this._comparator;
		for (; t;) {
			let r = n(e, t.key);
			if (r === 0) return !0;
			t = r < 0 ? t.left : t.right;
		}
		return !1;
	}
	forEach(e, t) {
		let n = this._root, r = [], i = !1;
		for (; !i;) n === null ? r.length === 0 ? i = !0 : (n = r.pop(), e.call(t, n), n = n.right) : (r.push(n), n = n.left);
		return this;
	}
	range(e, t, n, r) {
		let i = [], a = this._comparator, o = this._root, s;
		for (; i.length !== 0 || o;) if (o) i.push(o), o = o.left;
		else {
			if (o = i.pop(), s = a(o.key, t), s > 0) break;
			if (a(o.key, e) >= 0 && n.call(r, o)) return this;
			o = o.right;
		}
		return this;
	}
	keys() {
		let e = [];
		return this.forEach(({ key: t }) => {
			e.push(t);
		}), e;
	}
	values() {
		let e = [];
		return this.forEach(({ data: t }) => {
			e.push(t);
		}), e;
	}
	min() {
		return this._root ? this.minNode(this._root).key : null;
	}
	max() {
		return this._root ? this.maxNode(this._root).key : null;
	}
	minNode(e = this._root) {
		if (e) for (; e.left;) e = e.left;
		return e;
	}
	maxNode(e = this._root) {
		if (e) for (; e.right;) e = e.right;
		return e;
	}
	at(e) {
		let t = this._root, n = !1, r = 0, i = [];
		for (; !n;) if (t) i.push(t), t = t.left;
		else if (i.length > 0) {
			if (t = i.pop(), r === e) return t;
			r++, t = t.right;
		} else n = !0;
		return null;
	}
	next(e) {
		let t = this._root, n = null;
		if (e.right) {
			for (n = e.right; n.left;) n = n.left;
			return n;
		}
		let r = this._comparator;
		for (; t;) {
			let i = r(e.key, t.key);
			if (i === 0) break;
			i < 0 ? (n = t, t = t.left) : t = t.right;
		}
		return n;
	}
	prev(e) {
		let t = this._root, n = null;
		if (e.left !== null) {
			for (n = e.left; n.right;) n = n.right;
			return n;
		}
		let r = this._comparator;
		for (; t;) {
			let i = r(e.key, t.key);
			if (i === 0) break;
			i < 0 ? t = t.left : (n = t, t = t.right);
		}
		return n;
	}
	clear() {
		return this._root = null, this._size = 0, this;
	}
	toList() {
		return u(this._root);
	}
	load(e, t = [], n = !1) {
		let r = e.length, i = this._comparator;
		if (n && p(e, t, 0, r - 1, i), this._root === null) this._root = c(e, t, 0, r), this._size = r;
		else {
			let n = f(this.toList(), l(e, t), i);
			r = this._size + r, this._root = d({ head: n }, 0, r), this._size = r;
		}
		return this;
	}
	isEmpty() {
		return this._root === null;
	}
	get size() {
		return this._size;
	}
	get root() {
		return this._root;
	}
	toString(e = (e) => String(e.key)) {
		let t = [];
		return o(this._root, "", !0, (e) => t.push(e), e), t.join("");
	}
	update(e, t, o) {
		let s = this._comparator;
		this._root === null ? this._size++ : (this._root = n(e, this._root, s), s(e, this._root.key) !== 0 && this._size++);
		let { left: c, right: l } = i(e, this._root, s);
		s(e, t) < 0 ? l = r(t, o, l, s) : c = r(t, o, c, s), this._root = a(c, l, s);
	}
	split(e) {
		return i(e, this._root, this._comparator);
	}
	*[Symbol.iterator]() {
		let e = this._root, t = [], n = !1;
		for (; !n;) e === null ? t.length === 0 ? n = !0 : (e = t.pop(), yield e, e = e.right) : (t.push(e), e = e.left);
	}
};
function c(t, n, r, i) {
	let a = i - r;
	if (a > 0) {
		let o = r + Math.floor(a / 2), s = t[o], l = n[o], u = new e(s, l);
		return u.left = c(t, n, r, o), u.right = c(t, n, o + 1, i), u;
	}
	return null;
}
function l(t, n) {
	let r = new e(null, null), i = r;
	for (let r = 0; r < t.length; r++) i = i.next = new e(t[r], n[r]);
	return i.next = null, r.next;
}
function u(t) {
	let n = t, r = [], i = !1, a = new e(null, null), o = a;
	for (; !i;) n ? (r.push(n), n = n.left) : r.length > 0 ? (n = o = o.next = r.pop(), n = n.right) : i = !0;
	return o.next = null, a.next;
}
function d(e, t, n) {
	let r = n - t;
	if (r > 0) {
		let i = t + Math.floor(r / 2), a = d(e, t, i), o = e.head;
		return o.left = a, e.head = e.head.next, o.right = d(e, i + 1, n), o;
	}
	return null;
}
function f(t, n, r) {
	let i = new e(null, null), a = i, o = t, s = n;
	for (; o !== null && s !== null;) r(o.key, s.key) < 0 ? (a.next = o, o = o.next) : (a.next = s, s = s.next), a = a.next;
	return o === null ? s !== null && (a.next = s) : a.next = o, i.next;
}
function p(e, t, n, r, i) {
	if (n >= r) return;
	let a = e[n + r >> 1], o = n - 1, s = r + 1;
	for (;;) {
		do
			o++;
		while (i(e[o], a) < 0);
		do
			s--;
		while (i(e[s], a) > 0);
		if (o >= s) break;
		let n = e[o];
		e[o] = e[s], e[s] = n, n = t[o], t[o] = t[s], t[s] = n;
	}
	p(e, t, n, s, i), p(e, t, s + 1, r, i);
}
//#endregion
export { s as default };

//# sourceMappingURL=splaytree.js.map