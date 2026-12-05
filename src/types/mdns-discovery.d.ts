// Minimal typings for mdns-discovery 0.2 (the package ships none). Only what this adapter uses is declared.
declare module 'mdns-discovery' {
    namespace MulticastDNS {
        interface Options {
            /** Seconds until the result is reported */
            timeout?: number;
            /** Name of the PTR record to ask for */
            name?: string | string[];
            /** Only answers whose name starts with this text are reported, `*` for all */
            find?: string;
            returnOnFirstFound?: boolean;
        }

        interface Entry {
            /** Address of the device that answered */
            ip: string;
            type: 'answer' | 'query';
            name: string;
            /** Details of the DNS records, keyed by record type (`PTR`, `A`, ...) */
            [recordType: string]: unknown;
        }

        interface Instance {
            /** Reports all devices found when the timeout elapsed */
            run(readyCallback: (found: Entry[]) => void): this;
            /** Drops answers of devices whose `propName` is found in `arr` */
            setFilter(propName: string, arr: ReadonlyArray<Record<string, unknown>>): this;
            /** Closes the sockets and stops the timer, the callback of `run()` is not called anymore */
            close(): void;
        }
    }

    /** Can be called with or without `new` */
    function MulticastDNS(options?: MulticastDNS.Options): MulticastDNS.Instance;

    export = MulticastDNS;
}
