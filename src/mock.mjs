// In-memory stand-in for the Namecheap API, used by --demo and the tests. It
// copies the behaviour that can bite: setHosts replaces the whole zone, and MX
// rows vanish without an error unless EmailType is MX.

const DKIM =
	'v=DKIM1; k=rsa; p=MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAu3Vb0d3mFQk1xT8oZrJ7pYw2LhNf6cKsXeGqUaTtRb9vMjWnDy4iPzEoHl5CgSxQ8kVdBu0rAfYmZt7wJpNcLe2XhGiKs1OqTvUbRy6WnDzMa3PjElFo5CgSxHk9QdVt8BuArYf0mZwJ7pNcLe4XhGiKqIDAQAB';

const row = (Name, Type, Address, extra = {}) => ({ Name, Type, Address, MXPref: '10', TTL: '1799', ...extra });

const seed = () => ({
	'example.com': {
		mode: 'MX',
		hosts: [
			row('@', 'A', '192.0.2.10', { TTL: '300' }),
			row('@', 'AAAA', '2001:db8::10', { TTL: '300' }),
			row('@', 'CAA', '0 issue "letsencrypt.org"'),
			row('@', 'MX', 'mx1.example.net.', { MXPref: '10' }),
			row('@', 'MX', 'mx2.example.net.', { MXPref: '20' }),
			row('@', 'TXT', 'v=spf1 include:_spf.example.net ~all'),
			row('_dmarc', 'TXT', 'v=DMARC1; p=quarantine; rua=mailto:dmarc@example.com'),
			row('mail._domainkey', 'TXT', DKIM),
			row('app', 'CNAME', 'cname.hosting.example.net.'),
			row('docs', 'CNAME', 'docs-site.example.org.'),
			row('home', 'A', '198.51.100.23', { TTL: '60', IsDDNSEnabled: 'true' }),
			row('status', 'URL301', 'https://status.example.org/'),
			row('www', 'CNAME', 'example.com.'),
		],
		srv: [{ Service: '_sip.', Protocol: '_tcp', Priority: '10', Weight: '5', Port: '5060', Target: 'sip.example.net.' }],
	},
	'example.co.uk': {
		mode: 'NONE',
		hosts: [row('@', 'URL', 'http://www.example.co.uk/'), row('www', 'CNAME', 'parkingpage.example.net.')],
		srv: [],
	},
	'example.net': {
		mode: 'FWD',
		hosts: [row('@', 'A', '203.0.113.80'), row('@', 'TXT', 'v=spf1 include:spf.example.net ~all', { AssociatedAppTitle: 'FWD' })],
		srv: [],
	},
	'example.org': { mode: 'NONE', external: true, hosts: [], srv: [] },
});

export let zones = seed();
export const reset = () => {
	zones = seed();
};
export const settings = { latency: 200 };

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const attrs = (o) =>
	Object.entries(o)
		.map(([k, v]) => `${k}="${esc(v)}"`)
		.join(' ');
const envelope = (status, errors, command, body) => ({
	status: 200,
	body: `<?xml version="1.0" encoding="utf-8"?>
<ApiResponse Status="${status}" xmlns="http://api.namecheap.com/xml.response">
	<Errors>${errors}</Errors><Warnings /><RequestedCommand>${esc(command.toLowerCase())}</RequestedCommand>
	${body}<Server>DEMO</Server><GMTTimeDifference>--5:00</GMTTimeDifference><ExecutionTime>0.1</ExecutionTime>
</ApiResponse>`,
});
const ok = (command, body) => envelope('OK', '', command, `<CommandResponse Type="${command}">${body}</CommandResponse>`);
const fail = (command, number, message) => envelope('ERROR', `<Error Number="${number}">${esc(message)}</Error>`, command, '');

let nextId = 1000;

export async function handle(p) {
	await new Promise((r) => setTimeout(r, settings.latency));
	const command = p.Command;

	if (command === 'namecheap.domains.getList') {
		const list = Object.entries(zones)
			.map(
				([Name, z], i) =>
					`<Domain ${attrs({ ID: i + 1, Name, User: 'demo', Created: '01/15/2024', Expires: '01/15/2028', IsExpired: false, IsLocked: false, AutoRenew: true, WhoisGuard: 'ENABLED', IsPremium: false, IsOurDNS: !z.external })} />`,
			)
			.join('');
		return ok(
			command,
			`<DomainGetListResult>${list}</DomainGetListResult><Paging><TotalItems>${Object.keys(zones).length}</TotalItems><CurrentPage>1</CurrentPage><PageSize>100</PageSize></Paging>`,
		);
	}

	const domain = `${p.SLD}.${p.TLD}`;
	const zone = zones[domain];
	if (!zone) return fail(command, 2019166, 'Domain not found');
	if (zone.external) return fail(command, 2030288, 'Cannot complete this command as this domain is not using proper DNS servers');

	if (command === 'namecheap.domains.dns.getHosts') {
		const hosts = zone.hosts
			.map(
				(h) =>
					`<host ${attrs({ HostId: nextId++, AssociatedAppTitle: '', FriendlyName: '', IsActive: 'true', IsDDNSEnabled: 'false', ...h })} />`,
			)
			.join('');
		return ok(
			command,
			`<DomainDNSGetHostsResult Domain="${domain}" EmailType="${zone.mode}" IsUsingOurDNS="true">${hosts}</DomainDNSGetHostsResult>`,
		);
	}

	if (command === 'namecheap.domains.dns.getsrvrecords') {
		const records = zone.srv
			.map(
				(r) =>
					`<Records>${Object.entries(r)
						.map(([k, v]) => `<${k}>${esc(v)}</${k}>`)
						.join('')}</Records>`,
			)
			.join('');
		return ok(command, records && `<Result>${records}</Result>`);
	}

	if (command === 'namecheap.domains.dns.setHosts') {
		const mode = p.EmailType ?? zone.mode;
		const hosts = [];
		for (let i = 1; p[`RecordType${i}`]; i++) {
			const Type = p[`RecordType${i}`];
			if (Type === 'MX' && mode !== 'MX') continue;
			if (Type === 'MXE' && mode !== 'MXE' && mode !== 'MX') continue;
			let Address = p[`Address${i}`];
			if (/^(CNAME|MX|NS|ALIAS)$/.test(Type) && !Address.endsWith('.')) Address += '.';
			const was = zone.hosts.find((h) => h.Name === p[`HostName${i}`] && h.Type === Type);
			hosts.push(
				row(p[`HostName${i}`], Type, Address, {
					TTL: p[`TTL${i}`] ?? '1799',
					MXPref: p[`MXPref${i}`] ?? '10',
					...(was?.IsDDNSEnabled && { IsDDNSEnabled: was.IsDDNSEnabled }),
				}),
			);
		}
		zone.hosts = hosts;
		zone.mode = mode;
		return ok(command, `<DomainDNSSetHostsResult Domain="${domain}" IsSuccess="true"><Warnings /></DomainDNSSetHostsResult>`);
	}
	return fail(command, 1010104, 'Parameter Command is invalid');
}
